/**
 * Shared types used across importer, server, and frontend.
 *
 * Design notes:
 * - These types define the API contract, not the DB schema directly.
 * - The server maps DB rows to these shapes; the frontend consumes them.
 * - Keep flat where possible for serialization simplicity.
 * - JSONB fields use Record<string, unknown> at the DB layer but typed
 *   interfaces at the API layer where the shape is known.
 */

// ── Import / Provenance ──────────────────────────────────────

export type SourceSystem =
  | 'cb_xml'           // combined.dnd40.xml (primary)
  | 'sheepy_export'    // Sheep-y raw JSON/SQL export
  | 'sheepy_viewer'    // Sheep-y offline viewer data
  | 'combined_json'    // Old Character Builder combined.json
  | 'homebrew';        // User-created content

export type ImportStatus = 'running' | 'completed' | 'failed' | 'dry_run';

// ── Rules Element (raw XML representation) ───────────────────

export interface RulesElementRaw {
  internalId: string;       // e.g. "ID_FMP_POWER_10"
  name: string;
  type: string;             // Original XML type, e.g. "Power", "Feat"
  source: string;           // Book name from source attribute
  revisionDate: string | null;
  category: string;         // Normalized category slug
  prereqs: string | null;
  printPrereqs: string | null;
  flavor: string | null;
  specifics: Record<string, string>;    // All <specific name="X">V</specific>
  rules: RuleNode[];                    // Parsed <rules> children
  categoryRefs: string[];               // <Category> value split by comma
  narrativeText: string | null;         // Free-form text outside tags
  rawXml: string;                       // Full original XML preserved
}

export interface RuleNode {
  tag: 'statadd' | 'grant' | 'select' | 'modify' | 'replace' | 'textstring' | 'drop';
  attrs: Record<string, string>;
}

// ── Compendium Entry (normalized, API-ready) ─────────────────

export interface CompendiumEntry {
  id: string;               // UUID
  internalId: string;       // Original XML internal-id
  category: string;         // Normalized category slug
  name: string;
  level: number | null;
  tier: string | null;      // 'heroic' | 'paragon' | 'epic'
  sourceBook: string;
  keywords: string[];       // Parsed keyword list

  // Power-specific (promoted from JSONB for indexed queries)
  actionType: string | null;
  powerUsage: string | null;  // 'At-Will' | 'Encounter' | 'Daily'
  powerType: string | null;   // 'Attack' | 'Utility' | 'Feature'
  attackType: string | null;      // Base delivery type: 'Melee' | 'Ranged' | 'Close' | 'Area' | 'Personal' | 'Special'
  attackTypeDetail: string | null; // Full attack string, e.g. "Close burst 3 within 10 squares" (detail view only)
  className: string | null;   // From display text; use relationships for authoritative class membership
  displayText: string | null; // e.g. "Warlord Utility 6"

  // Item-specific (promoted from JSONB for indexed queries)
  magicItemType: string | null; // 'Armor' | 'Weapon' | 'Implement' | etc.
  rarity: string | null;       // 'Common' | 'Uncommon' | 'Rare'
  itemSlot: string | null;     // 'Head' | 'Neck' | 'Waist' | etc.
  goldCost: number | null;

  // Cross-category (promoted for list views and builder)
  shortDescription: string | null;
  prereqs: string | null;       // Machine-parseable prerequisite string
  printPrereqs: string | null;  // Human-readable prerequisite display

  // Full content
  fields: Record<string, string>;  // All remaining specifics
  /** 0.8.367 (migration 105): a power's attack-line labels in the order the book prints them, only where the
   *  order cannot be read from its lines (`rules/powerLineOrder.ts`). Kept beside `fields`, never inside it. */
  fieldOrder?: string[] | null;
  flavor: string | null;
  description: string;      // Narrative/body text
  rulesText: string | null; // Human-readable rules summary
}

// ── List view DTO (subset sent for paginated lists) ──────────
// The API returns this for /entries?category=power&page=1.
// Avoids sending full description/rulesText/fields for list views.

export interface CompendiumListItem {
  id: string;
  internalId: string;
  category: string;
  name: string;
  level: number | null;
  tier: string | null;
  /** Monsters: 'Brute', 'Artillery', … (may carry ', Leader'). */
  combatRole?: string | null;
  /** Monsters: 'Standard' | 'Minion' | 'Elite' | 'Solo'. */
  groupRole?: string | null;
  sourceBook: string;
  keywords: string[];
  actionType: string | null;
  powerUsage: string | null;
  powerType: string | null;
  attackType: string | null;
  className: string | null;
  displayText: string | null;
  magicItemType: string | null;
  rarity: string | null;
  itemSlot: string | null;
  goldCost: number | null;
  shortDescription: string | null;
  printPrereqs: string | null;
  flavor: string | null;
  // Homebrew
  isHomebrew?: boolean;
  homebrewSource?: string | null;
  // Power picker extras (populated only in builder power queries)
  attackAbility?: string | null;  // Abbreviated ability mod, e.g. "Int", "Str"
  damageDice?: string | null;     // Dice expression from Hit field, e.g. "1d8", "2d6"
}

// ── Relationship between entries ─────────────────────────────

export type RelationshipType =
  | 'grants'            // A grants B (e.g. racial trait grants a power)
  | 'belongs_to'        // A belongs to B (e.g. power belongs to class)
  | 'prerequisite'      // A requires B
  | 'part_of_set'       // A is part of item set B
  | 'class_feature_of'  // A is a class feature of class B
  | 'racial_trait_of'   // A is a racial trait of race B
  | 'replaces'          // A replaces B
  | 'augments';         // A is augment version of B

export interface EntryRelationship {
  id: string;
  fromEntryId: string;
  toEntryId: string;
  relationship: RelationshipType;
  metadata: Record<string, unknown>;
}

// ── Source Book ──────────────────────────────────────────────

export interface SourceBook {
  id: string;
  name: string;
  abbreviation: string | null;
  bookType: string | null;  // 'core', 'supplement', 'magazine', etc.
  isHomebrew: boolean;      // true if all entries from this source are homebrew
}

// ── Enrichment / Override ────────────────────────────────────

export type EnrichmentSource = 'xml_derived' | 'sheepy_logic' | 'manual_override' | 'computed';
export type Confidence = 'high' | 'medium' | 'inferred';

export interface Enrichment {
  id: string;
  entryId: string;
  field: string;
  value: string;
  source: EnrichmentSource;
  confidence: Confidence;
  reason: string | null;
}

// ── Content Visibility (unified across all content types) ────

/**
 * Visibility levels for user-created content.
 * - private: Only the owner can see it
 * - shared: Owner + specific users in sharedWith[] can see it
 * - campaign: All members of campaigns it's shared to can see it
 * - unlisted: Anyone with the link can see it (hidden from community browser)
 * - public: Anyone can see it (appears in community browser)
 */
export type ContentVisibility = 'private' | 'shared' | 'campaign' | 'unlisted' | 'public';

// ── Community Interactions (likes, comments) ─────────────────

export type CommunityContentType = 'character' | 'homebrewPack' | 'map' | 'monster';

export interface ContentLike {
  uid: string;
  contentType: CommunityContentType;
  contentId: string;
  createdAt: unknown;
}

export interface ContentComment {
  id: string;
  uid: string;
  username: string;
  contentType: CommunityContentType;
  contentId: string;
  text: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface FirestoreContentComment extends ContentComment {
  id: string;
}

export type CommunitySortMode = 'newest' | 'oldest' | 'popular' | 'mostLiked' | 'recentlyUpdated';

// ── User (Firebase Auth mapped) ──────────────────────────────

export interface User {
  id: string;               // Internal UUID
  firebaseUid: string;      // Firebase Auth UID
  email: string | null;
  username: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  authProvider: string | null;  // 'google', 'email', 'anonymous'
  createdAt: string;
  lastLoginAt: string | null;
}

// ── Character Live Session State (Phase 1) ───────────────────
// Stored at /characters/{charId}/live/current in Firestore.
// Tracks real-time HP, conditions, and power usage during play sessions.

export interface CharacterLiveState {
  currentHp: number;
  maxHp: number;           // cached from build for quick display
  tempHp: number;
  surgesUsed: number;
  maxSurges: number;       // cached from build
  /** Healing surge value cached from the build (¼ max HP + bonuses).
   *  Optional: docs created before v0.6.032 lack it — fall back to ¼ maxHp. */
  surgeValue?: number;
  actionPoints: number;
  milestones: number;
  conditions: string[];    // e.g. 'dazed', 'prone', 'bloodied', 'marked'
  /** Condition ids marked "save ends" — a saving throw (d20 ≥ 10) at end of
   *  turn removes them. Optional: docs created before v0.6.029 lack it. */
  saveEnds?: string[];
  ongoingDamage: Array<{ amount: number; type: string }>;
  /** Manual session-time resistances/vulnerabilities (potions, auras, DM
   *  rulings). Merged with build resistances for display — 4e resistances
   *  don't stack, the higher value wins. Optional: pre-v0.6.032 docs lack it. */
  tempResistances?: Array<{ type: string; amount: number; kind: 'resist' | 'vulnerable' }>;
  /** 0.8.351 (F-MISC): the table's standing misc number on each defence (DM fiat), set in play — never
   *  the build. Added to the sheet's displayed defences while playing. Absent / 0 = none. */
  miscDefense?: Partial<Record<'ac' | 'fort' | 'ref' | 'will', number>> | null;
  /** Turn engine (v0.6.033): encounter/round tracking + per-turn action chips.
   *  Absent = not in an encounter. */
  turnState?: {
    inEncounter: boolean;
    round: number;
    /** true = still available this turn */
    actions: { standard: boolean; move: boolean; minor: boolean; immediate: boolean };
  } | null;
  /** Turn-relative expiry tags for active conditions. Absent entry = manual
   *  removal. Save-ends stays in saveEnds[] — this map only adds turn tags. */
  conditionDurations?: Record<string, 'startOfMyNextTurn' | 'endOfMyNextTurn' | 'encounter'>;
  /** Manual regeneration: applied (with confirmation) at the start of each
   *  turn while HP > 0; whileBloodiedOnly gates to bloodied (common form). */
  regeneration?: { amount: number; whileBloodiedOnly: boolean } | null;
  /** Custom free-text timed effects (turn engine v2): table-invented effects
   *  ("+2 from bard song", "marked by ogre") with the same turn-relative
   *  expiry tags conditions use, or 'manual' (remove by hand). Expiry runs
   *  inside startTurn/endTurn/endEncounter; extended rest clears all.
   *  Absent = pre-v2 docs. Layered beside conditions[] per the v1 design
   *  ("a custom-effects list can layer on later without schema conflict"). */
  customEffects?: Array<{
    id: string;
    label: string;
    duration: 'startOfMyNextTurn' | 'endOfMyNextTurn' | 'encounter' | 'manual';
    note?: string;
  }>;
  /** Tracked diseases (DMG p.49 disease track). Stage persists through rests —
   *  at the end of each extended rest the character makes an Endurance check
   *  against the disease's DCs to improve, maintain, or worsen. Stage 0 =
   *  cured (kept until removed so the recovery is visible). Absent =
   *  pre-v0.6.087 docs. */
  diseases?: Array<{
    id: string;
    name: string;
    /** Current stage: 0 = cured, maxStage = the disease's final state. */
    stage: number;
    maxStage: number;
    level?: number;
    /** Compendium entry id when added from the compendium. */
    entryId?: string;
    /** Per-stage rules text, index = stage number (0..maxStage), when known. */
    stageText?: string[];
    /** The disease's Endurance check line ("11 or lower: worsens…"). */
    checkText?: string;
  }>;
  powersUsed: Record<string, boolean>; // entryId -> true if used (encounter/daily)
  itemsUsed: Record<string, boolean>;  // entryId -> true if daily item power used
  /** 0.8.351 (Improved Pact Weapon, Power Strike, Inspiring Word): uses already spent of a card that can be
   *  used more than once per encounter, while some remain (`rules/powerUses`). The card reads used (`powersUsed`) only
   *  when the last one goes. Absent = pre-0.8.351 docs (every card one use). */
  powerUsesSpent?: Record<string, number>;
  /** Session overrides for item Property-effect toggles, keyed
   *  `${itemId}:${effectId}`. Flips a situational item bonus on/off mid-
   *  combat (shift, shapeshift, etc.) without editing the saved character.
   *  Syncs to all viewers; cleared by an extended rest. Absent = pre-v0.6.042. */
  itemEffectOverrides?: Record<string, boolean>;
  /** 0.8.351 (B-RULES2): `failures` = failed death saves since the last rest; `stabilized` = a Heal check (DC 15)
   *  stopped the death saves until the character takes damage. `successes` is unused from 0.8.351 (4e has no success
   *  track; old docs may carry a count). */
  deathSaves: { successes: number; failures: number; stabilized?: boolean };
  notes: string;
  updatedAt: unknown;      // Firestore serverTimestamp
  updatedBy: string;       // uid
}

// ── Homebrew Content (Phase 2) ───────────────────────────────
// Packs stored at /homebrewPacks/{packId} in Firestore.
// Entries stored at /homebrewPacks/{packId}/entries/{entryId}.
//
// Categories are restricted to D&D 4e game content — no generic uploads.

export type HomebrewCategory =
  // Core character options
  | 'power'          // At-will, encounter, daily, utility powers
  | 'feat'           // Heroic, paragon, epic feats
  | 'item'           // Magic items, mundane equipment, armor, weapons
  | 'race'           // Playable races
  | 'class'          // Classes and class features
  | 'paragonPath'    // Paragon paths (level 11+)
  | 'epicDestiny'    // Epic destinies (level 21+)
  | 'background'     // Character backgrounds (skill bonuses, etc.)
  | 'theme'          // Character themes (Dark Sun, etc.)
  // Monsters & encounters
  | 'monster'        // Monster stat blocks
  | 'trap'           // Traps and hazards
  | 'hazard'         // Environmental hazards
  | 'skillChallenge' // Skill challenge frameworks
  // Other game content
  | 'ritual'         // Ritual spells
  | 'disease'        // Diseases and poisons
  | 'companion'      // Familiars, animal companions, mounts
  // Imported plumbing (.part files): class features, builds, grants — not
  // directly pickable, resolved via grant chains from their parent element.
  | 'component'
  // AppendNodes overlay (.part files): appends rules/specifics to an EXISTING
  // official element (identified by sourceInternalId) instead of defining a
  // new one. Merged at bundle-load time; never pickable.
  | 'overlay';

/** Human-readable labels for homebrew categories. */
export const HOMEBREW_CATEGORY_LABELS: Record<HomebrewCategory, string> = {
  power: 'Power',
  feat: 'Feat',
  item: 'Item / Equipment',
  race: 'Race',
  class: 'Class',
  paragonPath: 'Paragon Path',
  epicDestiny: 'Epic Destiny',
  background: 'Background',
  theme: 'Theme',
  monster: 'Monster',
  trap: 'Trap',
  hazard: 'Hazard',
  skillChallenge: 'Skill Challenge',
  ritual: 'Ritual',
  disease: 'Disease / Poison',
  companion: 'Companion / Familiar',
  component: 'Component (internal)',
  overlay: 'Overlay (modifies official)',
};

/** Category groups for organized display. */
export const HOMEBREW_CATEGORY_GROUPS: Array<{ label: string; categories: HomebrewCategory[] }> = [
  {
    label: 'Character Options',
    categories: ['power', 'feat', 'item', 'race', 'class', 'paragonPath', 'epicDestiny', 'background', 'theme'],
  },
  {
    label: 'Monsters & Encounters',
    categories: ['monster', 'trap', 'hazard', 'skillChallenge'],
  },
  {
    label: 'Other Game Content',
    categories: ['ritual', 'disease', 'companion'],
  },
];

export interface HomebrewPack {
  ownerUid: string;
  ownerUsername: string;
  name: string;
  description: string;
  visibility: ContentVisibility;
  sharedWith: string[];     // UIDs with explicit read access (used when visibility='shared')
  tags: string[];
  categories: HomebrewCategory[];  // categories present in this pack
  entryCount: number;
  subscriberCount: number;
  /** 0.8.349 (NdH8swQOtLS0NNu8FLss): the pack's ITEM entries are the DM's alone unless an entry says
   *  otherwise (`HomebrewEntry.visibility`). Absent = false: every item shows to everyone who can read the pack.
   *  A display filter, not a lock — whoever can read the pack can still read its entries through Firestore. */
  hiddenFromPlayers?: boolean;
  /** 0.8.351 (H-GIFT2): how many of the pack's entries are DM only (`visibility: 'dm'`). Kept by the owner's client
   *  with `entryCount` (firebaseHomebrew `_refreshPackCategories`), so a reader's count is `entryCount -
   *  hiddenEntryCount` without reading the hidden entries (which the rules refuse them). Absent = 0 / unknown. */
  hiddenEntryCount?: number;
  /** Denormalized rating stats (updated when users rate) */
  ratingCount?: number;
  ratingAverage?: number;   // 0-5, 1 decimal place
  createdAt: unknown;
  updatedAt: unknown;
}

export interface FirestoreHomebrewPack extends HomebrewPack {
  id: string;
}

export interface HomebrewEntry {
  name: string;
  category: HomebrewCategory;
  level: number | null;
  tier: string | null;           // 'heroic' | 'paragon' | 'epic'
  keywords: string[];
  actionType: string | null;
  powerUsage: string | null;     // 'At-Will' | 'Encounter' | 'Daily'
  powerType: string | null;      // 'Attack' | 'Utility' | 'Feature'
  attackType: string | null;     // 'Melee' | 'Ranged' | 'Close' | 'Area' | 'Personal'
  className: string | null;
  displayText: string | null;
  magicItemType: string | null;
  rarity: string | null;
  itemSlot: string | null;
  goldCost: number | null;
  shortDescription: string | null;
  printPrereqs: string | null;
  flavor: string | null;
  fields: Record<string, string>; // Hit, Effect, Target, Benefit, Property, Power, etc.
  description: string;
  rulesText: string | null;
  /**
   * Mechanical effects as rule nodes — same format as official XML data.
   * When present, the interpreter evaluates these through the same pipeline
   * as official content. Homebrew entries without rules are display-only.
   *
   * Example: A homebrew race with +2 Str, Speed 7 would have:
   *   [
   *     { tag: "statadd", attrs: { name: "Strength", value: "+2" } },
   *     { tag: "statadd", attrs: { name: "Speed", value: "+7" } }
   *   ]
   */
  rules?: RuleNode[];
  /**
   * Original CBLoader internal-id (e.g. "ID_LAD_WEAPON_127") when this entry
   * was imported from a .part file. Preserving it lets grant chains and
   * requires checks inside the pack resolve, and (future) lets .dnd4e
   * character imports find the element. Absent on editor-authored entries.
   */
  sourceInternalId?: string | null;
  /**
   * The element's original .part XML, verbatim (capped ~60KB/entry). Kept so
   * a future parser fix can re-process imported homebrew in place — the
   * 2026-07-29 duplicate-specifics merge bug was unfixable for packs
   * imported before it because nothing retained the source. Absent on
   * editor-authored entries and on oversized elements.
   */
  sourceXml?: string;
  /** Who may read this entry — ENFORCED by firestore.rules since 0.8.351 (H-GIFT2, decision 20): 'players' (everyone
   *  who can read the pack) or 'dm' (the pack's owner, plus the readers the owner's campaigns let in through
   *  `homebrewPacks/{pack}/hiddenReaders/{uid}`). Always the RESOLVED value: the owner's client writes it from
   *  `visibilityChoice` and the pack's `hiddenFromPlayers` default, and scripts/backfill-homebrew-visibility-1105.mjs
   *  stamped every entry once. A reader's list query asks `where('visibility', '==', 'players')`.
   *  (0.8.349–0.8.350 stored the editor's choice here, null meaning "pack default"; the backfill moved that choice to
   *  `visibilityChoice`.) Any entry kind, not only items. */
  visibility?: HomebrewEntryVisibility | null;
  /** 0.8.351: the editor's choice — 'players', 'dm', or null = follow the pack's `hiddenFromPlayers` default (which
   *  covers ITEMS only; any other kind follows 'players'). */
  visibilityChoice?: HomebrewEntryVisibility | null;
  createdAt: unknown;
  updatedAt: unknown;
}

export type HomebrewEntryVisibility = 'players' | 'dm';

export interface FirestoreHomebrewEntry extends HomebrewEntry {
  id: string;
  packId: string;
}

// ── Campaign Handouts / Attachments ─────────────────────────
// Stored at /campaigns/{campaignId}/handouts/{handoutId}.
// DM uploads files (PDF, PNG, JPG) and shares with specific players or all.

/** Allowed file types for campaign handouts. No videos, no executables. */
export const ALLOWED_HANDOUT_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'] as const;
export const MAX_HANDOUT_SIZE_BYTES = 5 * 1024 * 1024;  // 5MB per file
export const MAX_CAMPAIGN_STORAGE_BYTES = 50 * 1024 * 1024;  // 50MB per campaign

export interface CampaignHandout {
  name: string;
  description?: string;
  /** Firebase Storage path */
  storagePath: string;
  /** Download URL */
  downloadUrl: string;
  /** MIME type */
  mimeType: string;
  /** File size in bytes */
  sizeBytes: number;
  /** Who can see this handout: 'all' or specific UIDs */
  visibleTo: 'all' | string[];
  /** Who uploaded it */
  uploadedBy: string;
  createdAt: unknown;
}

export interface FirestoreCampaignHandout extends CampaignHandout {
  id: string;
}

// Campaign messaging (private conversations) lives in messaging.ts.

// ── Campaign Management (Phase 3) ────────────────────────────
// Campaigns stored at /campaigns/{campaignId} in Firestore.
// Members at /campaigns/{campaignId}/members/{uid}.
// Encounter at /campaigns/{campaignId}/encounter/current.
// Log at /campaigns/{campaignId}/log/{logId}.
// Invite codes at /inviteCodes/{code}.

export interface CampaignSettings {
  // Visibility — what players can see
  showOtherCharacters: boolean;      // Players see other PCs' character sheets
  showOtherCharacterHP: boolean;     // Players see other PCs' HP values
  showMonsterHP: boolean;            // Players see monster HP bars (vs just bloodied)
  showMonsterNames: boolean;         // Show monster names or "???"

  // Player actions — what players can do
  allowPlayerHpEdit: boolean;        // Players can edit their own HP
  allowPlayerConditions: boolean;    // Players can add/remove own conditions
  /** 0.8.365 (0CEZCxuG): a player may remove a condition or effect from their OWN hero at the table (the strip's
   *  pop-up of their token), and the table log says so. Absent = on. */
  playersRemoveOwnConditions?: boolean;
  allowPlayerDiceRolls: boolean;     // Players can roll dice freely (vs DM-controlled)
  restrictedChat: boolean;           // Players can only chat on their turn
  /** Campaign messaging D1: players may start and send in player-only conversations. Off (absent) by default;
   *  when it goes off, existing player-only conversations stay readable but refuse new messages. */
  playerMessaging?: boolean;

  // Combat — encounter mechanics
  turnTimerSeconds: number | null;   // null = no timer, else seconds per turn
  autoRollInitiative: boolean;       // Auto-roll at encounter start vs manual
  xpTracking: boolean;               // Track XP earned per session
  diagonalsCost15?: boolean;         // Measure: every 2nd diagonal costs 2 (1-2-1); off = flat 1 (4e RAW)
  resistAllStacks?: boolean;         // House rule: overlapping resistances SUM (RAW: highest applies). Default off.
  lockToTurn?: boolean;              // While an encounter runs, players can only launch attacks on their turn (interrupts still ask the DM). Default off.
  /** 0.8.345: rolled damage lands on the targets as the roll finishes — attacks the DM's client resolves
   *  (monsters, DM-run characters) and players' resolved hits the DM used to approve one by one. Absent = on. */
  autoApplyDamage?: boolean;
  /** 0.8.345: a character's cards keep to one standard, one move and one minor action per turn while an
   *  encounter runs (a minor may be paid with an unused move or standard; an action point adds a standard); a card past
   *  the budget asks before it goes through. Absent = on. */
  enforceActions?: boolean;

  // Content — what content is available
  homebrewAllowed: boolean;          // Allow homebrew content in this campaign
  allowedPackIds: string[];          // Specific homebrew packs allowed (empty = all allowed)
  /** 0.8.349 (NdH8swQOtLS0NNu8FLss): the campaign's override for DM-only homebrew items — its players see
   *  them in the item browsers. `all`: every DM-only item in the packs attached to this campaign and in the DM's own
   *  packs; `packIds`: every DM-only item of those packs; `entryIds`: single items (`homebrew:<pack>:<entry>`). */
  revealHomebrew?: { all?: boolean; packIds?: string[]; entryIds?: string[] };

  // Access — who can join
  allowSpectators: boolean;          // Whether spectators can join
}

export type CampaignRole = 'dm' | 'co-dm' | 'player' | 'spectator';

export interface CampaignMemberPermissions {
  canEditMap: boolean;
  canManageEncounter: boolean;
  canManageTokens: boolean;       // all tokens (DM/Co-DM) or own only (player)
  canRevealFog: boolean;
  canChat: boolean;
  canRollDice: boolean;
  canViewMonsterStats: boolean;
}

/** Returns default permissions for a given campaign role. */
export function getDefaultPermissions(role: CampaignRole): CampaignMemberPermissions {
  switch (role) {
    case 'dm':
    case 'co-dm':
      return {
        canEditMap: true,
        canManageEncounter: true,
        canManageTokens: true,
        canRevealFog: true,
        canChat: true,
        canRollDice: true,
        canViewMonsterStats: true,
      };
    case 'player':
      return {
        canEditMap: false,
        canManageEncounter: false,
        canManageTokens: false, // own tokens only (enforced at app level)
        canRevealFog: false,
        canChat: true,
        canRollDice: true,
        canViewMonsterStats: false,
      };
    case 'spectator':
      return {
        canEditMap: false,
        canManageEncounter: false,
        canManageTokens: false,
        canRevealFog: false,
        canChat: false,
        canRollDice: false,
        canViewMonsterStats: false,
      };
  }
}

/** Resolve effective permissions: role defaults merged with any overrides. */
export function getEffectivePermissions(role: CampaignRole, overrides?: Partial<CampaignMemberPermissions> | null): CampaignMemberPermissions {
  const defaults = getDefaultPermissions(role);
  if (!overrides) return defaults;
  return { ...defaults, ...overrides };
}

export interface Campaign {
  name: string;
  description: string;
  dmUid: string;
  dmUsername: string;
  inviteCode: string;
  memberUids: string[];
  settings: CampaignSettings;
  /** Homebrew pack IDs shared to this campaign (for monster library) */
  sharedMonsterPackIds: string[];
  /** Editor map IDs shared to this campaign (for map library) */
  sharedMapIds: string[];
  /** DM-granted character control: charId → member uid. The grantee can
   *  play that character AT THIS CAMPAIGN's table (deck, status strip,
   *  live HP) — covers companions and absent players. DM-writable only;
   *  scoped to this campaign by construction. */
  controlGrants?: Record<string, string>;
  /** Characters the DM has hidden from the players at this campaign
   *  (Discord: "add a character but have it hidden to the
   *  players … a private NPC character"). DM-writable only — the campaign
   *  doc's `allow update: if isDM()` already sees to that. Every roster,
   *  party view and the VTT's party list filters on this; the character
   *  document's own read rule enforces it when the DM owns the character
   *  (see `hiddenInCampaigns` in firestore.rules). */
  hiddenCharacterIds?: string[];
  /** 0.8.325 (Discord: "the ability for characters to be in campaign, but not in party"): characters the DM
   *  has BENCHED — still linked to the campaign and listed on its roster (a retired PC, a player's spare, an NPC ally
   *  waiting in town), but out of the party: the party bar, readiness, treasury, XP awards, initiative and the table's
   *  party list leave them out. DM-writable only, as `hiddenCharacterIds` is. */
  benchedCharacterIds?: string[];
  createdAt: unknown;
  updatedAt: unknown;
}

export interface FirestoreCampaign extends Campaign {
  id: string;
}

// ── Campaign gifts (0.8.349, NdH8swQOtLS0NNu8FLss) ─────────────────
// /campaigns/{campaignId}/gifts/{giftId}. The DM (or a co-DM) offers one homebrew item to one player's character;
// the server never writes user data and the player owns the character document, so the gift waits here until the
// player accepts (their client adds the item to the character and carries the entry into its homebrew snapshot) or
// declines. firestore.rules: create by the DM team, read by the DM team and the recipient, the recipient alone flips
// `status` once.

export type CampaignGiftStatus = 'offered' | 'accepted' | 'declined';

export interface CampaignGift {
  /** The pack entry the gift is a copy of. `rootId` = `homebrew:<packId>:<entryId>`.
   *  0.8.351 (H-GIFT2): a compendium item given from the table's item browser has `packId: ''`, `entryId` = its
   *  internal id and `rootId` = the same id; its `itemSnapshot.entries` is empty (the compendium serves it). */
  itemRef: { packId: string; entryId: string; rootId: string };
  itemName: string;
  /** The entry's display fields, for the inbox card and the inventory row (the recipient may not be able to read the
   *  pack: a DM-only item, or a private pack). */
  itemFields: {
    category: string;
    magicItemType: string | null;
    itemSlot: string | null;
    rarity: string | null;
    level: number | null;
    goldCost: number | null;
    fields: Record<string, string>;
    description: string;
  };
  /** The converted entries the character's homebrew snapshot keeps for this item (the 0.8.342 snapshot path:
   *  `payload.homebrewSnapshot.entries`), and the pack's name for the snapshot's pack list. */
  itemSnapshot: { entries: unknown[]; packName: string };
  toUid: string;
  toCharId: string;
  toCharName: string;
  fromUid: string;
  fromName: string;
  note: string | null;
  status: CampaignGiftStatus;
  createdAt: unknown;
  respondedAt?: unknown;
}

export interface FirestoreCampaignGift extends CampaignGift {
  id: string;
  campaignId: string;
}

/** 0.8.351 (H-GIFT2): what the character document keeps of each gift it accepted — `characters/{id}.acceptedGifts
 *  [giftId]`, a top-level field no builder save writes. It is the gift's version stamp: a builder whose payload's
 *  `giftsApplied` lacks the id re-applies the item from this copy (another open tab's save dropped it), even after the
 *  DM cleared the gift document. */
export interface AcceptedGiftRecord {
  campaignId: string;
  itemRef: CampaignGift['itemRef'];
  itemName: string;
  itemFields: CampaignGift['itemFields'];
  itemSnapshot: CampaignGift['itemSnapshot'];
  /** Milliseconds since the epoch. */
  acceptedAt: number;
}

export interface CampaignMember {
  role: CampaignRole;
  username: string;
  characterIds: string[];
  joinedAt: unknown;
  /** Custom permission overrides (if null, uses role defaults) */
  permissionOverrides?: Partial<CampaignMemberPermissions> | null;
}

export interface FirestoreCampaignMember extends CampaignMember {
  uid: string;
}

export interface EncounterCombatant {
  id: string;                // local UUID for this combatant slot
  name: string;
  type: 'pc' | 'npc' | 'monster';
  initiative: number;
  initiativeModifier: number; // for tie-breaking and auto-roll
  charId: string | null;     // linked character doc ID (for PCs)
  tokenId: string | null;    // linked token on the map
  hp: number | null;
  maxHp: number | null;
  conditions: string[];
  isDelayed: boolean;
  isReadied: boolean;
  /** DM/player-entered trigger for a readied action ("when the orc moves adjacent"). */
  readiedTrigger?: string | null;
  isHidden: boolean;         // DM-only visibility (hidden monsters show as "???" to players)
  isDefeated: boolean;       // HP <= 0 or manually marked defeated
  immediateUsedThisRound: boolean; // 4e: one immediate action per round
  ownerId: string;           // Firebase UID of the controlling player (or DM)
  /** Surprised at encounter start: skipped during the surprise round, grants CA. */
  surprised?: boolean;
  /** Failed death saving throws this encounter (dying PCs; 3 = dead). */
  deathSaveFails?: number;
}

// ── Combat log (structured table record; plans/combat-log) ─────────────
// PUBLIC doc = what the table would hear. DM-only math lives in the
// private/dm subdoc (defense values, roll-vs-defense, monster intake).

export type CombatLogKind =
  | 'power' | 'damage' | 'heal' | 'condition' | 'save' | 'death-save'
  | 'ongoing' | 'move' | 'skill' | 'challenge' | 'rest' | 'xp' | 'roll' | 'note';

export interface CombatLogIntakeStep {
  label: string;
  kind: 'vuln' | 'resist' | 'reduction' | 'half' | 'tempHp';
  delta: number;
  after: number;
}

export interface CombatLogTarget {
  name: string;
  tokenId?: string | null;
  side?: 'pc' | 'enemy' | 'ally';
  outcome?: 'hit' | 'miss' | 'crit' | 'effect';
  damage?: { total: number; type?: string | null } | null;
  conditions?: string[];
  /** PC-target intake math — party-public, like a real table. */
  intake?: CombatLogIntakeStep[] | null;
  /** Which RESOLUTION this row is: "<attackId>#<swing index>". A two-swing card
   *  writes two rows naming the same creature, and the DM math under them used to
   *  be found by token id, which cannot tell the swings apart (and matched by NAME
   *  across two monsters called the same thing). The private row carries the same
   *  string. Absent on an effect row and on anything a table writer logged. */
  ref?: string | null;
  /** 0.8.311 (Discord): the damage roll behind this row's number, party-public — "2d8 [5, 3] + 4 = 12".
   *  The attack roll and the defense stay DM math; the dice a seat rolled for damage are its own to see. */
  roll?: string | null;
  /** 0.8.348 (D-REROLL): the swing's d20 was rerolled — "rerolled 4 → 17" (the naturals only), party-public like the
   *  damage dice; absent for an unseen attacker. */
  reroll?: string | null;
  /** 0.8.351 (F-MISC): the seat's misc number on this attack roll — "by hand +2"; party attackers only. */
  byHand?: string | null;
  /** 0.8.367 (lane N, EEFq99od): what changed this row's damage and why — "24 → 12: insubstantial", "15 → 0: immune to fire";
   *  party-public (logEntries.ts `damageReasonText`). Absent when nothing did. */
  reducedBy?: string | null;
}

export interface CombatLogEntry {
  id?: string;
  ts: number;                       // epoch ms (client clock; ordering key)
  round?: number | null;
  kind: CombatLogKind;
  actor: { name: string; tokenId?: string | null; side?: 'pc' | 'enemy' | 'ally'; hidden?: boolean };
  power?: { name: string; usage?: string | null } | null;
  targeting?: { form: string; sizeText?: string | null } | null;  // "Blast 3"
  targets?: CombatLogTarget[];
  /** Skill checks / challenges: what was rolled and against what. */
  check?: { skill: string; total?: number | null; dc?: number | null; success?: boolean | null; tally?: string | null } | null;
  /** Plain narration (legacy logDoorEvent lines). */
  note?: string | null;
  createdBy: string;
}

export interface CombatLogDmPrivate {
  /** Who acted, named even when the public entry hides them ("Something
   *  in the dark"). Engine projections fill it; table writers may omit. */
  actor?: { name: string; tokenId?: string | null } | null;
  targets: Array<{
    tokenId?: string | null;
    name?: string;
    /** The public row this math belongs to — `CombatLogTarget.ref`. */
    ref?: string | null;
    attackRoll?: {
      d20?: number | null; bonus?: number | null; total: number; vsDefense: string; defenseValue: number;
      /** Everything beyond the power's printed attack bonus (combat
       *  advantage, cover, charge, marked …). Without it a logged roll
       *  cannot be reproduced — engine plan Appendix D #35. */
      situational?: number | null;
      outcome?: 'hit' | 'miss' | 'crit' | 'autoMiss' | null;
      /** The roll's terms in engine order, when the writer has them. */
      terms?: Array<{ label: string; value: number; type?: string }> | null;
    } | null;
    intake?: CombatLogIntakeStep[] | null;
    /** 0.8.317: the damage dice of an attacker the table cannot see. They are `CombatLogTarget.roll` for a seen
     *  attacker; an unseen one's dice and bonus labels are withheld from the seats (redact.ts), so they live
     *  here, with the DM math. */
    roll?: string | null;
  }>;
}

// NOTE (zones & auras, Wave 4 Bet 1): turn-aware zone lifecycle lives on
// the MAP-side ZoneEffect (client engine/types.ts) — the VTT already had
// a full zone system (template placement, round durations, manager
// panel), so phase 1 extends it instead of a parallel encounter-doc
// model. Pure lifecycle helpers: shared/rules/zones.ts.

export interface EncounterState {
  active: boolean;
  round: number;
  turnIndex: number;
  combatants: EncounterCombatant[];
  /** When true, PCs share a turn block and monsters of same type share a block */
  groupInitiative: boolean;
  /** ID of combatant currently resolving an immediate interrupt/reaction (null = normal flow) */
  interruptingCombatantId: string | null;
  /** True while the surprise round is being played out (before round 1 proper). */
  surpriseRound?: boolean;
  updatedAt: unknown;
  updatedBy: string;
}

export type CampaignLogType =
  | 'join' | 'leave' | 'damage' | 'heal'
  | 'condition' | 'rest' | 'initiative'
  | 'level-up' | 'note' | 'chat'
  // VTT session events (Phase 11)
  | 'encounter-start' | 'encounter-end'
  | 'round' | 'turn'
  | 'attack' | 'power'
  | 'death-save' | 'milestone'
  | 'session-start' | 'session-end'
  // Campaign continuity (roadmap A1)
  | 'xp';

// ── Campaign continuity: XP awards (roadmap A1) ─────────────────────────────
// Campaign-scoped character state — XP (and later gold/inventory) lives with
// the CAMPAIGN, never inside builder payloads, so builds stay portable.

/** `campaigns/{id}/characterState/{charId}` — running totals per character. */
export interface CampaignCharacterState {
  xp: number;
  /** Number of awards that touched this character (cheap history hint). */
  xpAwardCount: number;
  /** Campaign gold (roadmap A5) — party treasury lives with the campaign,
   *  separate from builder equipment, so builds stay portable. */
  gold?: number;
  /** Free-text consumables/notes line ("2× potion of healing, sunrod"). */
  consumables?: string;
  updatedAt: unknown;
}

export interface FirestoreCampaignCharacterState extends CampaignCharacterState {
  charId: string;
}

/** `campaigns/{id}/awards/{awardId}` — immutable award history entries. */
export interface XpAward {
  /** "Session 12 — Irontooth's lair", "Quest: seal the rift", … */
  label: string;
  totalXp: number;
  /** charId → that character's share. */
  perCharacter: Record<string, number>;
  awardedBy: string;
  awardedByName: string;
  createdAt: unknown;
}

export interface FirestoreXpAward extends XpAward {
  id: string;
}

// ── Scene planner (roadmap B1) ───────────────────────────────────────────────
// `campaigns/{id}/scenePlan/{sceneId}` — the DM's script for the night.
// REFS ONLY: scenes point at prep docs/maps; content is never duplicated.
// DM/Co-DM read+write; scenes are spoilers, players never see them.

export interface PlannedScene {
  /** Fractional ordering (insert-between without renumbering). */
  order: number;
  title: string;
  /** DM-only prep notes. */
  notes: string;
  /** Boxed text — broadcast to the table via the read-aloud overlay. */
  readAloud: string;
  mapId: string | null;
  mapName: string | null;
  encounterId: string | null;
  encounterName: string | null;
  challengeId: string | null;
  challengeName: string | null;
  trapId: string | null;
  trapName: string | null;
  status: 'pending' | 'done';
  updatedAt: unknown;
}

export interface FirestorePlannedScene extends PlannedScene {
  id: string;
}

// ── Campaign recruitment (roadmap C4) ────────────────────────────────────────
// A SEPARATE opt-in doc at campaignListings/{campaignId} — publishing a
// listing never exposes the campaign doc itself (members, settings, maps
// stay private). Public read; DM-only write.

export interface CampaignListing {
  campaignId: string;
  dmUid: string;
  dmUsername: string;
  name: string;
  /** The pitch — tone, setting, what kind of table this is. */
  pitch: string;
  /** Free text: "Sundays 7pm ET, weekly" — no scheduling engine, on purpose. */
  schedule: string;
  seatsOpen: number;
  /** 'open' shows in the browse list; 'closed' keeps the page reachable
   *  (links stay valid) but marked full. */
  status: 'open' | 'closed';
  createdAt: unknown;
  updatedAt: unknown;
}

/** campaignListings/{campaignId}/requests/{uid} — one per user, by design.
 *  Acceptance writes the invite code INTO the request doc; the requester
 *  reads their own doc. No cross-user messaging surface exists. */
export interface SeatRequest {
  uid: string;
  username: string;
  message: string;
  status: 'new' | 'accepted' | 'declined';
  /** Set by the DM on accept — the requester joins at /join/<code>. */
  inviteCode: string | null;
  createdAt: unknown;
}

export type LfgFormat = 'vtt' | 'in-person' | 'play-by-post' | 'any';
export type LfgExperience = 'new' | 'returning' | 'veteran';

/** LFG board post (roadmap C1): a PLAYER looking for a game. One per
 *  user (doc id = uid). The DM side is CampaignListing. */
export interface LfgPost {
  uid: string;
  username: string;
  /** Short pitch about yourself as a player. */
  note: string;
  /** How to reach you — typically a Discord handle. Shown publicly;
   *  the poster chooses what to share. Empty = via profile only. */
  contact: string;
  /** Free text: "US East, weekday evenings". No scheduling engine. */
  timezone: string;
  format: LfgFormat;
  experience: LfgExperience;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface CampaignLogEntry {
  type: CampaignLogType;
  actorUid: string;
  actorName: string;
  targetCharId: string | null;
  targetName: string | null;
  message: string;
  timestamp: unknown;
  /** Outcome tint for attack/roll lines in the session log — 'crit' beats
   *  'hit' beats 'miss' when a volley mixes outcomes. Absent = neutral. */
  tone?: 'hit' | 'miss' | 'crit' | null;
}

export interface FirestoreCampaignLogEntry extends CampaignLogEntry {
  id: string;
}

// ── VTT Map Types (Phase 6) ──────────────────────────────────

export interface MapToken {
  id: string;
  name: string;
  charId: string | null;
  x: number;               // grid column (0-based)
  y: number;               // grid row (0-based)
  size: 1 | 2 | 3 | 4;    // 1=medium, 2=large, 3=huge, 4=gargantuan
  color: string;           // hex color for token circle
  tokenType: 'pc' | 'npc' | 'monster' | 'object';
  visible: boolean;        // false = DM only
  conditions: string[];
  hp: number | null;       // for NPCs managed by DM
  maxHp: number | null;
}

export interface MapObject {
  id: string;
  x: number;
  y: number;
  width: number;           // in grid cells
  height: number;          // in grid cells
  objectType: 'wall' | 'door' | 'pillar' | 'water' | 'difficult' | 'pit';
  color: string;
  label: string | null;
  blocksMovement: boolean;
}

export interface MapEffect {
  id: string;
  cells: Array<{ x: number; y: number }>;
  effectType: string;      // 'zone-fire', 'zone-cold', 'difficult', etc.
  color: string;
  opacity: number;
  label: string | null;
}

export interface CampaignMap {
  name: string;
  gridWidth: number;
  gridHeight: number;
  cellPx: number;          // display size per cell in pixels
  backgroundColor: string;
  fogEnabled: boolean;
  fogRevealed: boolean[];  // flat array: index = y * gridWidth + x
  tokens: MapToken[];
  objects: MapObject[];
  effects: MapEffect[];
  createdAt: unknown;
  updatedAt: unknown;
}

export interface FirestoreCampaignMap extends CampaignMap {
  id: string;
}

export interface DiceRollLog {
  rollerUid: string;
  rollerName: string;
  expression: string;
  results: number[];       // individual die values (non-dropped)
  total: number;
  label: string | null;
  isPrivate: boolean;      // DM-only rolls
  charId: string | null;
  timestamp: unknown;
  /** Damage type when known ("fire", "cold"…) — colors the 3D dice. */
  damageType?: string | null;
}

export interface FirestoreDiceRoll extends DiceRollLog {
  id: string;
}

// ── Parse Issue ──────────────────────────────────────────────

export type Severity = 'info' | 'warning' | 'error' | 'fatal';

export interface ParseIssue {
  importRunId: string;
  elementId: string | null;
  severity: Severity;
  issueType: string;
  message: string;
  context: Record<string, unknown>;
}
