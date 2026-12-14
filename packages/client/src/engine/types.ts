// ── Tool types ──────────────────────────────────────────────────────────────

export type EditorToolId =
  | 'paint' | 'erase' | 'rect' | 'room' | 'corridor' | 'fill'
  | 'wall' | 'door' | 'object' | 'select' | 'light'
  | 'measure' | 'label' | 'template'
  | 'fogReveal' | 'fogHide' | 'terrainMarker' | 'scatter'
  | 'forcedMovement' | 'token' | 'pan' | 'trap' | 'elevation' | 'stamp';

/** Tools that stay available in PLAY MODE — running the table, not
 *  building the map. Build tools (terrain, walls, objects, lights) hide;
 *  their keyboard shortcuts go inert. Door stays: click-to-open/close
 *  (and trap springing) is play's signature interaction. */
export const PLAY_TOOL_IDS: ReadonlySet<EditorToolId> = new Set([
  'select', 'pan', 'measure', 'door',
  'fogReveal', 'fogHide',
  'template', 'terrainMarker', 'forcedMovement', 'token',
  'label',
]);

// ── Wall / Door types ───────────────────────────────────────────────────────

export type WallType = 'normal' | 'terrain' | 'invisible' | 'ethereal';
export type DoorType = 'regular' | 'secret' | 'locked';
export type DoorState = 'open' | 'closed';

export interface WallSegment {
  id: string;
  x1: number; y1: number; // start point (world pixels)
  x2: number; y2: number; // end point (world pixels)
  type: WallType;
  visible?: boolean;  // default true — per-item visibility in layer tree
  locked?: boolean;   // default false — per-item lock in layer tree
}

export interface DoorSegment {
  id: string;
  wallId: string;
  position: number; // 0-1 along the wall
  /** 0.8.317 (delve generator v11): 2 = a DOUBLE door — one door across two squares of its wall, centred on
   *  `position` (a delve puts it on a two-square wall of its own, at 0.5). Absent = a single door. */
  span?: number;
  type: DoorType;
  state: DoorState;
  visible?: boolean;
  locked?: boolean;         // layer tree lock (prevents editing)
  isLocked?: boolean;       // in-game lock state (requires DC check to open)
  lockDC?: number;          // DC to pick/force the lock (default 20)
  lockDescription?: string; // "Rusted iron lock", "Arcane ward", etc.
  // ── Declarative trigger: trap springs when the door is first opened ──────
  isTrapped?: boolean;      // DM-only until sprung
  trapName?: string;        // "Poison Needle Trap"
  trapNote?: string;        // read-aloud / effect text shown when sprung
  trapSprung?: boolean;     // fired already (springs once)
}

// ── Placed objects ──────────────────────────────────────────────────────────

export interface PlacedObject {
  id: string;
  assetPath: string;
  /** User-supplied image (data: URL until save uploads it to Storage,
   *  https after) — overlay map pieces, custom props. When set, assetPath
   *  is '' and the engine loads this instead (dropping a second
   *  image should overlay, not replace the backdrop). */
  imageUrl?: string;
  x: number; y: number; // world position (CENTER point)
  width: number;
  height: number;
  rotation: number;  // radians
  flipX: boolean;
  flipY: boolean;
  tint: number;      // hex color, 0xffffff = no tint
  opacity: number;   // 0-1
  locked: boolean;
  visible?: boolean;  // default true — per-item visibility in layer tree
  groupId?: string;   // optional group membership
  // ── Declarative interactions (authored in the editor, executed in the VTT) ──
  /** Lootable container: items players can take (chest, crate, body…). */
  containerItems?: Array<{ name: string; note?: string }>;
  /** Boxed text the DM reveals to the whole table by clicking the object. */
  readAloud?: string;
  /** Solid prop (pillar, boulder, statue): cells under its footprint are
   *  untraversable for player movement. Movement-only — it does NOT block
   *  sight (you can see past a pillar's corner; wall it if it should). */
  blocksMovement?: boolean;
  /** Lever/plate: clicking this object toggles the linked door. */
  linkedDoorId?: string;
  /** Stairs/portal: DM clicking this loads another of their maps. */
  transitionMapId?: string;
  /** Ambient-effect region: this object is an invisible rect that EMITS
   *  particles (rain over the courtyard, fog in the crypt). assetPath is
   *  'weather:<type>'; no sprite renders — the WeatherSystem owns the
   *  visuals, the editor draws a dashed outline for authoring. Move/resize/
   *  rotate ride the normal SelectTool handles. */
  emitter?: WeatherEmitterConfig;
  /** Animated prop: SFX art that should move (9-frame fire flipbooks,
   *  portal slow-spin, ward pulse). Default true for NEW placements of
   *  those families; absent on legacy objects = static, so nobody's saved
   *  map starts moving without consent. */
  animated?: boolean;
}

// ── Ambient effects (weather / particles) ───────────────────────────────────

export type WeatherEmitterType =
  | 'rain' | 'snow' | 'ash' | 'fog' | 'smoke' | 'clouds' | 'leaves'
  | 'embers' | 'fireflies' | 'sparkles' | 'wisps' | 'dust' | 'birds'
  | 'lightning' | 'water';

export interface WeatherEmitterConfig {
  type: WeatherEmitterType;
  /** Particle density 0.05–1 (fraction of the per-area budget). */
  density: number;
  /** Particle size multiplier 0.3–3 ("large snow over a small area"). */
  particleScale: number;
  /** Wind/travel direction in degrees, 0 = →, 90 = ↓ (screen space). */
  windDeg: number;
  /** Tint for colorable art / drawn particles (hex int). 0xffffff = natural. */
  color: number;
  /** Render depth: 'above' = in front of tokens (default; rain, birds),
   *  'belowTokens' = under minis but over props, hidden by fog-of-war
   *  (ground fog rolling under the party), 'belowObjects' = under
   *  furniture/trees (low mist hugging the floor). */
  layer?: 'above' | 'belowTokens' | 'belowObjects';
}

export interface LightSource {
  id: string;
  x: number; y: number;
  radius: number;       // in grid cells
  color: number;        // hex
  intensity: number;    // 0-1
  animation: 'none' | 'flicker' | 'pulse';
  visible?: boolean;
  locked?: boolean;
}

// ── Effects / Zones ─────────────────────────────────────────────────────────

export type ZoneSourceType = 'closeBurst' | 'closeBlast' | 'areaBurst' | 'wall' | 'manual';

export interface ZoneEffect {
  id: string;
  cells: string[];   // "x,y" keys
  color: number;     // hex int (PixiJS)
  opacity: number;   // 0-1
  label: string;     // display name (same as "name" in plan)
  // Extended fields for 4e zones:
  description?: string;
  sourceType?: ZoneSourceType;
  sourceSize?: number;
  duration?: number | null;   // null = indefinite
  roundPlaced?: number;
  hidden?: boolean;           // toggled by DM in zone manager
  // ── Zones & auras phase 1 (Wave 4 Bet 1) — turn-aware lifecycle ──────
  /** 4e duration semantics beyond flat round counts. 'rounds' (or absent)
   *  keeps the classic duration/roundPlaced behavior. */
  durationType?: 'rounds' | 'endOfOwnerNext' | 'saveEnds' | 'sustain' | 'endOfEncounter';
  /** Combatant whose power created this — sustain/expiry prompts fire at
   *  the start of THEIR turn. */
  ownerCombatantId?: string;
  ownerName?: string;
  /** 0.8.369 (ORhjG0BD): the token of the creature whose power placed it — the zone's card names the maker as each
   *  viewer is shown that creature (hidden: "an unseen creature"), not by the name stored at placement. */
  ownerTokenId?: string;
  /** 0.8.369 review (F1): whose card placed it — a hero's (public at the table) or a creature's (its name and text are
   *  kept from a player who is not shown that creature's powers; utils/zoneLabel `zoneOwnerView`). */
  ownerKind?: 'hero' | 'creature';
  powerName?: string;
  sustainAction?: 'minor' | 'move' | 'standard';
  /** Round this zone was last sustained (sustain durations only). */
  lastSustainedRound?: number;
  /** 0.8.365 (lane R2 item 5): the power's Sustain line (at the owner's level and scores) — laid again, or its clocks
   *  renewed, each time the zone is sustained (VttPage layZoneSustain). */
  sustainLine?: string;
  /** Aura: anchored to this token — cells recompute when it moves. */
  anchorTokenId?: string;
  /** Aura radius in cells (with anchorTokenId). */
  auraRadius?: number;
  /** Per-item lock in layer tree (read/written by the layerTree store) */
  locked?: boolean;
}

// ── Labels ──────────────────────────────────────────────────────────────────

export interface MapLabel {
  id: string;
  x: number; y: number;
  text: string;
  fontSize: number;
  color: number;
  visible?: boolean;
  locked?: boolean;
  /** DM-only note: hidden from player views in the VTT. */
  dmOnly?: boolean;
}

// ── Traps & hazards (4e) ────────────────────────────────────────────────────

export interface MapTrap {
  id: string;
  /** Covered cell rect (cell coordinates). */
  x: number; y: number; w: number; h: number;
  name: string;               // "Pit Trap", "Doomspore Cloud"
  note: string;               // read-aloud / effect text shown when sprung
  /** Traps start hidden from players; hazards are visible terrain. */
  kind: 'trap' | 'hazard';
  /** Proving Grounds automation (wave 2): with this set, the spring
   *  RESOLVES itself — attack roll vs the walker, damage, rider — and an
   *  adjacent hero can disarm it with Thievery. Absent on DM-table traps
   *  (narrative spring only; the DM adjudicates). */
  proving?: {
    level: number;
    defense: 'AC' | 'Reflex' | 'Fortitude';
    attackBonus: number;
    /** Dice expression ("2d6+3"). */
    damage: string;
    /** Optional rider on hit. */
    rider?: 'slowed' | 'prone';
    perceptionDc: number;
    disarmDc: number;
    xp: number;
    /** Set when neutralized by Thievery (renders like sprung, logs differently). */
    disarmed?: boolean;
  };
  /** Runtime: fired this session (banner shown, overlay revealed). */
  sprung?: boolean;
  /** Runtime: shown to players without springing (detected via Perception). */
  revealed?: boolean;
}

// ── Terrain markers (4e) ────────────────────────────────────────────────────

export type TerrainMarkerType =
  | 'difficult' | 'blocking' | 'hindering' | 'challenging'
  /** Cover (-2 attacks vs creatures in/behind it) and concealment (-2 vs
   *  creatures in it) — attack resolution auto-applies the penalty when
   *  the TARGET stands on a marked cell (corner-to-corner RAW approximated
   *  cell-wise; the DM stays the authority via the situational chips). */
  | 'cover' | 'concealment'
  /** Squeeze (Map Diagonals ticket): a crack/crawlway tighter than 5 ft —
   *  only Tiny/Small creatures (or phasing tokens) can pass, and slowly
   *  (counts as difficult for them). Blocks everyone else's movement. */
  | 'squeeze';

export interface TerrainMarker {
  cell: string;           // "x,y"
  type: TerrainMarkerType;
  visible?: boolean;
  locked?: boolean;
  /** 0.8.366 (utils/tableMarks): marked by the DM at a campaign table (kept in the map's runtime record, not the map). */
  table?: boolean;
}

// ── Layer config ────────────────────────────────────────────────────────────

export interface LayerConfig {
  id: string;
  label: string;
  visible: boolean;
  locked: boolean;
  opacity: number;  // 0-1, default 1
}

export type EditorMode = 'edit' | 'play';

// ── Map snapshot for undo/redo ──────────────────────────────────────────────

export interface MapSnapshot {
  tiles: Record<string, string>;
  walls: WallSegment[];
  doors: DoorSegment[];
  objects: PlacedObject[];
  lights: LightSource[];
  effects: ZoneEffect[];
  labels: MapLabel[];
  terrainMarkers: TerrainMarker[];
  traps: MapTrap[];
  elevations?: Record<string, number>;
  fogRevealed: string[];
  exploredCells: string[];
  tokens: MapToken[];
  /** Imported background rides undo like everything else — without it,
   *  undoing an import/remove left the image inconsistent with history.
   *  Optional: pre-fix snapshots on the stack lack it (undefined = leave
   *  the current background alone). */
  backgroundImageUrl?: string | null;
  backgroundOpacity?: number;
  /** Background placement in grid cells; null/absent = full-grid stretch. */
  backgroundTransform?: { x: number; y: number; w: number; h: number } | null;
  /** Map-level context (Dungeon Forge and other map-wide ops replace
   *  these wholesale). Optional: pre-existing stack entries lack them,
   *  and restore leaves current values alone in that case. */
  gridWidth?: number;
  gridHeight?: number;
  smoothDiagonals?: boolean;
  mapName?: string;
  mapId?: string | null;
}

// ── Creature sizes (4e PHB) ──────────────────────────────────────────────────

export type CreatureSize = 'tiny' | 'small' | 'medium' | 'large' | 'huge' | 'gargantuan';

/** Number of grid cells per side for each size category. */
export const CREATURE_SIZE_CELLS: Record<CreatureSize, number> = {
  tiny:        1,
  small:       1,
  medium:      1,
  large:       2,
  huge:        3,
  gargantuan:  4,
};

/** A token's altitude badge (delves, 0.8.317): "↑2" for a creature 2 squares up; null on the ground or unknown. */
export function tokenAltitudeLabel(altitude: number | null | undefined): string | null {
  return typeof altitude === 'number' && Number.isFinite(altitude) && altitude > 0 ? `↑${Math.round(altitude)}` : null;
}

// ── Map tokens ───────────────────────────────────────────────────────────────

export type StatusEffect =
  | 'bloodied' | 'dazed' | 'dominated' | 'dying' | 'helpless'
  | 'immobilized' | 'marked' | 'petrified' | 'prone' | 'restrained'
  | 'slowed' | 'stunned' | 'surprised' | 'unconscious' | 'weakened';

/** Token allegiance for border coloring. */
export type TokenAlignment = 'ally' | 'enemy' | 'neutral' | 'controlled';

export interface MapToken {
  id: string;
  name: string;
  /** Phasing/incorporeal: this token ignores wall-collision on player
   *  moves (ghosts, burrowers, DM's call). DM toggles it per token. */
  passWalls?: boolean;
  /** Top-left grid cell (world-pixel of top-left corner = x * cellSize) */
  x: number;
  y: number;
  /** Floor this token stands on (absent = 0). Tokens are global — they
   *  move BETWEEN floors — so they carry a floor id instead of living in
   *  the per-floor payloads. */
  floor?: number;
  /** Which placed encounter this token came from (durable grouping). */
  encounterLabel?: string;
  size: CreatureSize;
  /** Portrait / token image URL (optional — fallback is colored circle) */
  imageUrl?: string;
  /** Fallback circle color (hex int) */
  color: number;
  /** Initials shown in fallback circle */
  initials: string;
  currentHp?: number;
  maxHp?: number;
  /** 0.8.347: temporary hit points on a monster/NPC token (a character's live in its live doc) — spent before HP. */
  tempHp?: number;
  statusEffects: StatusEffect[];
  /** Linked Heroic4e character ID */
  characterId?: string;
  /** Elevation in squares (positive = flying, negative = burrowing) */
  elevation: number;
  /** Delves (0.8.317): squares the engine says this creature is up in the air — flying, hovering, levitating —
   *  above the ground it is over. The token shows it as "↑N". Absent or 0 = on the ground. */
  altitude?: number;
  /** True if only visible to DM */
  hidden: boolean;
  /** 0.8.351 (V-PERM): `hidden` was set because the DM hid this token's CHARACTER (campaign hiddenCharacterIds), not by
   *  the token's own Hide from Players — revealing the character un-hides only a token flagged this way. */
  hiddenWithCharacter?: boolean;
  /** Firebase UID of the owner (who can move this token) */
  ownerId: string;
  /** Vision range in squares for LoS fog (0 = no vision) */
  visionRange: number;
  /** Whether this token contributes to shared player vision */
  isPlayerControlled: boolean;
  /** Per-item lock in layer tree (separate from hidden which is DM-only visibility) */
  locked?: boolean;
  /** Allegiance border color: ally (green), enemy (red), neutral (yellow), controlled/dominated (blue) */
  alignment?: TokenAlignment;
  /** Name of the character marking this token (4e defender mark). Null = not marked. */
  markedBy?: string | null;
  /** Power/feature that created the mark (e.g., "Combat Challenge"). */
  markSource?: string | null;
  /** Initiative modifier for VTT quick-roll (defaults to 0 when absent; no writer sets it yet) */
  initiativeModifier?: number;
  /** Rich condition instances (id + duration + source) — the schema the
   *  effects system tracks and expires. `statusEffects` stays as the flat
   *  legacy mirror so older clients keep rendering something. */
  activeConditions?: Array<{
    conditionId: string;
    /** 0.8.363: see ConditionDuration (data/conditions4e) — `none`, save ends, the end / start of one creature's next
     *  turn (`whose` its token id or 'self', `whoseName` its name when laid), the encounter. */
    duration: { type: string; whose?: string; whoseName?: string; count?: number };
    source: string;
    /** 0.8.363: a custom effect's short name and optional note (its id starts with 'custom:'). */
    label?: string;
    note?: string;
    /** Additive defense adjustments (power buffs, Second Wind) — read by
     *  getTokenDefense. Keys: ac/fortitude/reflex/will/all; 0.8.363 (T2) `attack` — the holder's attack rolls. */
    bonuses?: Record<string, number>;
    /** 0.8.363 (T2 item 6): resistance (positive) or vulnerability (negative) by damage type or 'all' — read by the damage
     *  pipeline (useTokenEffects applyDamage) while the effect lasts. */
    resist?: Record<string, number>;
    /** 0.8.366 (Enr252Ol): a mark's penalty when its marker's is not the printed 2 (Mark of Warding: 3) —
     *  written by the engine mirror; read by utils/markPenalty. */
    markPenalty?: number;
    /** 0.8.370: the entry rides a stance's (rage's, aspect's, form's) clock — assuming another of that shape ends it
     *  (VttPage endOldStance; utils/powerOwnEffects `stanceEntriesToEnd`). */
    stanceShape?: string;
  }>;
  /** Ongoing damage entries ticking at this token's turn start. */
  ongoingDamage?: Array<{ amount: number; type: string }>;
  /** 0.8.351 (V-CTABLE, after F-MISC): the by-hand table's standing misc defense on this token — any number the DM
   *  rules (±20, zeros dropped), added to the defense every attack against the token reads (getTokenDefense). */
  miscDefense?: Partial<Record<'ac' | 'fort' | 'ref' | 'will', number>> | null;
  /** 0.8.353 (V-PERM-C, decision 8): a hero's public state — the wound word and the conditions on it — mirrored onto its
   *  token by the hero's own player and by the DM screens (utils/heroPublicState.ts), so the other players read what a
   *  tabletop shows without the character's live doc. Never hit point numbers. */
  heroState?: {
    wound: 'healthy' | 'bloodied' | 'dying' | 'stable' | 'unconscious' | 'dead'; conditions: string[];
    /** 0.8.363: how long each of those conditions lasts, from the live doc (absent = no set end). */
    clocks?: Record<string, 'saveEnds' | 'startOfMyNextTurn' | 'endOfMyNextTurn' | 'encounter'>;
  } | null;
  /** Monster stat block (JSON), attached when a library/encounter monster is
   *  placed — previously lived in an in-memory Map and vanished on reload. */
  monsterData?: string | null;
  /** DM-only free-text notes (Roll20 token gmnotes import; DM annotations).
   *  Shown in the token info popup for the DM, never to players. */
  gmNotes?: string | null;
  /** Expended encounter/recharge powers by name (recharge rolls clear them
   *  at turn start). */
  usedPowers?: Record<string, boolean>;
  /** 0.8.366 (aU27VzgN): its movement on its latest turn at a by-hand table (utils/lastMove) — written with
   *  the drop, so the DM can retrace it. Null = none kept. */
  lastMove?: import('../utils/lastMove.js').LastMove | null;
  /** Trap/hazard payload (JSON, trap-designer schema) — set when a saved
   *  trap is placed from the Encounter panel (roadmap B4). Trap tokens
   *  spawn hidden; the DM info popup renders this as a trap card. */
  trapData?: string | null;
  /** 0.8.348 (lane G-GEN): a delve patrol — the passage squares it walks (its own square first) and the plan id of
   *  the room whose garrison it belongs to. The engine walks it on the exploration clock. */
  /** 0.8.353 (generator v14): `squeeze` — a Large walker whose beat runs down a one-wide passage squeezes along it. */
  patrol?: { route: Array<{ x: number; y: number }>; homeRoomId: number; squeeze?: boolean } | null;
  /** Carried light source radius in squares (torch 5, lantern 10, sunrod
   *  20; PHB light sources). 0/absent = unlit. A lit token illuminates
   *  for EVERYONE under line-of-sight fog — light is public (
   *  "attach a Light Source to a Token"). */
  lightRadius?: number | null;
  /** 0.8.363 (ItSEXW7T, WnFIAblZ; utils/creatureView): what the DM lets the players know of this creature — its true
   *  name (absent = the campaign's Show Monster Names), origin/type/keywords, level and role, defenses, powers. */
  reveal?: { name?: boolean; origin?: boolean; levelRole?: boolean; defenses?: boolean; powers?: boolean } | null;
  /** 0.8.363: the DM's display name for an unnamed creature ("Hooded figure"), shown to players instead of its label. */
  alias?: string | null;
  /** 0.8.363: the creature's stable neutral label ("Creature A"), given once by the DM's screen. */
  label?: string | null;
  /** 0.8.366 (1lD3s05x): the campaign map this token stands on, at a campaign table. A token belongs to
   *  one map: the table shows the tokens of the map in view and no other. Absent on documents written before (they
   *  are the session's map's; the DM's tab writes the field on them). Never set in the Map Builder or a delve. */
  mapId?: string | null;
  /** 0.8.367 (ohCi0atm; utils/encounterMap): the saved encounter whose "Set this encounter up" placed this
   *  creature — setting it up again replaces these instead of doubling them. Absent on everything else. */
  fromEncounter?: string | null;
  /** 0.8.367 (utils/strayTokens): a token from before 0.8.366 (tokens had no map then) that the DM's tab put on the
   *  session's map; true until the DM reviews it (keep, move, remove). False = reviewed. */
  stray?: boolean | null;
  /** 0.8.367 (utils/strayTokens): when the token's document was last written (ms; 0 = not known). Read-only. */
  updatedAtMs?: number;
  /** 0.8.367 (lane S): a creature a Summoning power made at a by-hand table — the summoner's token id. Its player may
   *  create and remove such a token of their own (firestore.rules); it leaves when the fight ends. Null = not a summon. */
  summonOf?: string | null;
}

// ── Background image config (multi-background + grid alignment) ─────────────

export interface BackgroundImageConfig {
  id: string;
  url: string;           // data URL or asset URL
  /** Alignment transform */
  offsetX: number;       // world pixels
  offsetY: number;
  scale: number;         // 1.0 = original size
  rotation: number;      // radians
  /** Grid info (from source image) */
  imageGridWidth: number;  // squares in the source image
  imageGridHeight: number;
  /** Display */
  opacity: number;       // 0-1
  locked: boolean;
  visible: boolean;
  /** Associated auto-wall group ID (if walls were detected from this image). */
  wallGroupId?: string;
}

// ── Template tool state ──────────────────────────────────────────────────────

export type TemplateType = 'closeBurst' | 'closeBlast' | 'areaBurst' | 'wall';

export interface TemplateState {
  type: TemplateType;
  size: number;
  creatureSize: number;
  color: number;   // hex int
  originCell: { x: number; y: number } | null;   // for closeBlast
  wallCells: { x: number; y: number }[];          // for wall
  /** 0.8.363 (yZ7aEull): the pinned aim — a burst's centre, a blast's aim square — set by a click or tap, moved by a
   *  press or a drag; null while the template only follows the pointer as a ghost (engine/templates/templatePin.ts). */
  aimCell?: { x: number; y: number } | null;
  previewCells: { x: number; y: number }[];       // what "Place as Zone" places (the pinned template)
}

// ── Layer tree (Photoshop-style panel) ──────────────────────────────────────

export type LayerTreeNodeType = 'layer' | 'group' | 'item';

export type TreeColorTag = 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple' | null;

export interface LayerTreeNode {
  id: string;
  type: LayerTreeNodeType;
  /** Display label (derived from item data or user-set for groups) */
  label: string;
  /** Parent node id (null = root / top-level layer) */
  parentId: string | null;
  /** Which engine layer this node belongs to */
  layerId: string;
  /** Reference to the underlying store item id (only for type='item') */
  itemId?: string;
  /** Item subtype for icons: 'wall', 'door', 'object', 'light', 'zone', 'label', 'marker', 'token' */
  itemType?: string;
  visible: boolean;
  locked: boolean;
  /** Whether children are shown in the tree (only for layer/group) */
  expanded: boolean;
  /** Sort order within parent */
  order: number;
  /** Emoji icon */
  icon?: string;
  /** Color tag for visual categorization */
  colorTag?: TreeColorTag;
  /** User-given name for items with no name field of their own (lights,
   *  walls, objects). syncFromStore re-derives `label` on every store
   *  change — without this the rename vanished on the next edit and was
   *  never saved ("NW"/"NE" lights reset to default). */
  customLabel?: string;
}
