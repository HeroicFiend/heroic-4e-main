/**
 * 4e Encounter Engine — the type contract.
 *
 * Everything in this file is plain JSON (serializable, versioned, no
 * classes, no Sets, no Maps) so an EncounterState can be snapshotted to
 * Firestore, diffed, replayed, and projected. Sets are string arrays;
 * per-turn "sets" are arrays of ids. Nothing here imports Vue, Firestore,
 * or Pixi. See plans/proving-grounds/ENCOUNTER-ENGINE-PLAN.md §3.
 *
 * Determinism contract: all ids are opaque non-integer-like strings (a
 * key like "12" would be re-ordered by JS object iteration). Every roll
 * goes through the injected rng and is appended to state.rngLog; the
 * command log + rngLog reproduces a state bit-for-bit.
 */

// ── Ids and sides ─────────────────────────────────────────────────────────

export type CombatantId = string;
export type ObjectId = string;
export type PowerId = string;
export type EffectInstanceId = string;
export type DecisionId = string;
/** 0.8.367 (lane N, EEFq99od): one change to a damage packet as the engine made it — the reason in the
 *  engine's own words, what it did, and the damage after it (rules/damageIntake.ts `IntakeStep`). */
export interface DamageIntakeReason { label: string; kind: 'vuln' | 'resist' | 'reduction' | 'half' | 'tempHp'; delta: number; after: number }

export type Side = 'party' | 'enemy' | 'neutral';
/** Who issues commands for a combatant. `player:<uid>` = a human seat;
 *  `host` = the lease holder's own hero (no round trip); `brain` = the
 *  monster brain (or a hero bot / companion autopilot). */
export type Controller = `player:${string}` | 'host' | 'brain';

export type CombatantKind = 'pc' | 'monster' | 'companion' | 'object';
export type GroupRole = 'minion' | 'standard' | 'elite' | 'solo';
export type CreatureSize = 'tiny' | 'small' | 'medium' | 'large' | 'huge' | 'gargantuan';
export type DefenseKey = 'ac' | 'fort' | 'ref' | 'will';
export type AbilityKey = 'str' | 'con' | 'dex' | 'int' | 'wis' | 'cha';
export type ActionKind = 'standard' | 'move' | 'minor' | 'free' | 'immediateInterrupt' | 'immediateReaction' | 'opportunity' | 'none';
export type AttackKind = 'melee' | 'ranged' | 'close' | 'area';
/** A standing resistance. 0.8.330: `attackKind` scopes it to the damage of those attacks (see `Passives.resist`). */
export interface StandingResist { type: string; value: number; attackKind?: AttackKind[];
  /** 0.8.331 (Weapon of Defense: "…while you are holding the weapon"): held only while a hand holds the item of this name
   *  (its base weapon's name or its enchantment's, any +N aside). */
  whileHolding?: string;
  /** 0.8.362 (E2, Belt of Sonnlinor Righteousness: "…when you have 0 hit points or fewer"; Vessel's Resistance: "…while you
   *  are bloodied"): held only while this predicate of the creature's own state holds, judged when the damage lands. */
  predicate?: Predicate }

export interface Cell { x: number; y: number }
export interface Position extends Cell { elev: number }

// ── Battlefield ───────────────────────────────────────────────────────────

export type DoorState = 'open' | 'closed' | 'locked';

export interface DoorDef {
  id: ObjectId;
  /** Cells the door occupies (1 for a normal door, 2 for a double door).
   *  Empty for an edge door (see `edge`). */
  cells: Cell[];
  /** Edge door (Forge maps): the door sits on the wall BETWEEN two floor
   *  cells. While closed or locked it is a wall segment between `a` and
   *  `b` (movement, forced movement, sight, effect); open, the edge is
   *  clear. A creature in either cell can reach the door. */
  edge?: { a: Cell; b: Cell };
  /** 0.8.317 (delve generator v11): a DOUBLE door — one door across two adjacent squares of one wall. Every
   *  edge it spans, in order along the wall; `edge` is the first of them, so a reader that only knows `edge`
   *  still sees a real leaf. Absent on a single door. It is ONE door: one id, one state, so OpenDoor, CloseDoor,
   *  PickLock and ForceDoor act on both leaves at once (no command locks a door; a lock is set up with the map).
   *  Closed or locked, every edge is a wall to a walk, a push/pull/slide (`forcedStepOk`), sight and effect; open,
   *  every edge is clear. A creature in any flank square of any edge reaches it (`doorEdges`); CloseDoor is
   *  refused while a creature's space holds both squares of an edge (`doorStraddledBy`). */
  edges?: Array<{ a: Cell; b: Cell }>;
  state: DoorState;
  /** Thievery DC to pick, Athletics DC to force. */
  lockDc?: number;
  forceDc?: number;
  /** Room ids on each side, for the alert/noise model. */
  rooms?: [string, string];
  /** S10 (D1): a WARDED door will not open, pick or force until every listed room is cleared — the delve's
   *  finale door, so the finale cannot be entered (and the delve cannot end) with a main room untouched. The
   *  engine lifts the ward the moment the last listed room clears (`DoorWardLifted`) and deletes the field. */
  warded?: { untilCleared: string[] };
}

export interface RoomDef {
  id: string;
  cells: string[];
  /** Alert state of the room's garrison (delve phase machine §3.15). */
  status: 'held' | 'wary' | 'alerted' | 'cleared';
  /** Combatant ids garrisoned here (enemies). */
  members: CombatantId[];
  /** Round the garrison woke / the room was credited (delve bookkeeping:
   *  rounds per room = clearedRound − alertedRound + 1; the server's
   *  replay-verify re-derives the board tuple from these). */
  alertedRound?: number;
  clearedRound?: number;
  /** 0.8.317 (round 2): how high the room is in squares (a flyer's top stays under it). `null` = open sky, whatever the
   *  battlefield says; absent = `Battlefield.ceiling`. mapToEncounter gives a map room that names no height the
   *  indoor default (4 squares) and keeps a map's `null` as open sky. */
  ceiling?: number | null;
}

/** A wall segment between two adjacent cells (edge wall). Order of a/b
 *  is irrelevant; walls block movement, line of effect, and line of sight. */
export interface WallSegment { a: Cell; b: Cell }

/** 0.8.348 (lane G-GEN): a patrol's beat — see `Combatant.patrol`. */
export interface PatrolState {
  route: Cell[]; i: number; dir: 1 | -1;
  /** 0.8.351 (lane O-GEN, engine/patrols.ts): what the patrol is doing on the exploration clock — walking its beat
   *  (`route`, the default when absent), making for a sound it heard (`search`), or walking back to its beat (`return`). */
  mode?: 'route' | 'search' | 'return';
  /** 0.8.351: the last square a hero was seen or heard on, by this patrol — what it searches toward, and what it hunts
   *  in a fight when no hero is in sight (`patrolChaseGoal`). */
  lastSeen?: Cell;
  /** 0.8.353 (lane O-GEN2, engine/patrols.ts): what set the current search off — a sound (`door`, `trap`, `fight`) or
   *  a hero it almost saw (`glimpse`: "something moved"). Cleared when it takes up its beat again. */
  cause?: 'door' | 'trap' | 'fight' | 'glimpse';
  /** 0.8.353: exploration steps the search has left before the patrol gives up and walks back (`PATROL_SEARCH_STEPS`). */
  searchLeft?: number;
  /** 0.8.353: exploration steps it stands looking round the square it searched toward before it walks back. */
  lookLeft?: number;
  /** 0.8.353 (generator v14): a Large walker whose beat runs down a passage one square narrower than its body — it
   *  squeezes along it (RC: half speed, −5 to attack rolls, grants combat advantage; the `squeezing` condition). */
  squeeze?: boolean;
}

/**
 * Battlefield — walls, doors, terrain, rooms. Cell sets are "x,y" string
 * arrays (the client's cellKey convention). Blocked cells are solid
 * tiles: they stop movement, sight, and effect, and diagonal steps can
 * not cut their corners (RC p.201).
 */
export interface Battlefield {
  width: number;
  height: number;
  blocked: string[];
  difficult: string[];
  /** Hindering terrain (pits, fire, sluices): entering voluntarily is
   *  refused for the brain and prompts for a player (allowed); forced
   *  movement can end in it; `hazardDamage` applies on entry/turn start. */
  hazard: string[];
  hazardDamage?: Record<string, { amount: number; type: string; prone?: boolean }>;
  /** Painted cover cells (explicit override: a creature IN the cell has
   *  cover from every direction). */
  cover: string[];
  superiorCover: string[];
  /** Dim light / obscured cells: concealment for creatures inside. */
  concealment?: string[];
  totalConcealment?: string[];
  /** 0.8.353 (O-ITEMS2, plan decision 11 — RC p.220-221 "Light"): the map's own light layer, squares of dim light and
   *  of darkness (every other square is bright). Dim light conceals a creature from a viewer without low-light vision
   *  or darkvision, darkness totally from one without darkvision (lightVision1106.ts). Absent = all bright (the
   *  generator's rooms). */
  dimLight?: string[];
  darkness?: string[];
  /** Edge walls (segment raycaster). Optional — Forge maps are tile walls. */
  walls?: WallSegment[];
  doors: DoorDef[];
  rooms: RoomDef[];
  /** Elevation per cell in squares; absent = 0. */
  elevation?: Record<string, number>;
  /** 0.8.353 (lane O-FLOW-UX2, generator v15): a fog bank that is part of the MAP — it blocks line of sight like a zone
   *  with `blocksSight`, only as high as its `band` reaches (absent = every height; `{ low: 0, high: 0 }` = the ground
   *  level: a creature on a ledge two squares up, or flying, sees over it). Unlike a zone it never ends (no owner, no
   *  clock; a rest or the end of a fight leaves it). Absent = none. */
  fogBanks?: Array<{ cells: string[]; band?: { low: number; high: number } }>;
  /** 0.8.317 (round 2): the ceiling, in squares, over any cell no room gives one of its own (absent or `null` = open
   *  sky). */
  ceiling?: number | null;
  /** Cells that are a pit / fall edge with depth in squares (fall damage). */
  fallDepth?: Record<string, number>;
  /** 0.8.351 (V-TABLE-B, plan decision 26): which floor of a campaign table's map this battlefield is (absent = 0, or not a
   *  table). The engine fights on one floor at a time; `SwitchFloor` replaces the battlefield with another floor's. */
  floor?: number;
}

// ── Durations, conditions, effects on combatants ──────────────────────────

/**
 * Duration vocabulary (§3.8). `ownerId` for the turn-relative forms is
 * the combatant whose turn boundary ends the effect (the attacker for
 * "until the end of your next turn", the target for "until the end of
 * the target's next turn").
 */
export type Duration = { aftereffect?:Effect[] } & (
  | { kind: 'untilEndOfOwnerNextTurn'; ownerId: CombatantId }
  | { kind: 'untilStartOfOwnerNextTurn'; ownerId: CombatantId }
  | { kind: 'untilEndOfTargetNextTurn'; targetId: CombatantId }
  | { kind: 'untilEndOfThisTurn' }
  | { kind: 'saveEnds'; /** Applied when the save succeeds. */ aftereffect?: Effect[]; /** Replace this instance after a failed save; the next stage carries its own clock. */ onFailedSave?: Effect[];
      /** 0.8.318 (Specter of Doubt): "Each Failed Saving Throw: …" — applied EVERY time this save fails, the effect
       *  staying on (a staged `onFailedSave` replaces it instead). Run as the effect's source against its holder. */
      eachFailedSave?: Effect[]; /** Keep a staged effect independent of unrelated conditions of the same kind. */ saveTrack?: true; saveGroupId?: string; saveGroupKey?: string; saveBonus?:number }
  | { kind: 'untilEndOfEncounter' }
  | { kind: 'sustain'; action: 'minor' | 'move' | 'standard'; ownerId: CombatantId; lastSustainedRound: number }
  | { kind: 'rounds'; remaining: number }
  /** `form` (S6): which of the owner's stances the rider rides — a stance and a rage coexist, and a rider gated
   *  "while in beast form" must not end when an unrelated rage ends (the second review's finding). Absent = the
   *  stance entered with it (stamped from the owner's newest stance when the rider lands). */
  | { kind: 'stance'; ownerId: CombatantId; form?: 'stance' | 'rage' | 'aspect' | 'form';
      /** 0.8.351 (O-WEAPONS — Master's Blade, "you can have two stances active at the same time"): the stance condition
       *  this rider rides, stamped only while its owner may hold two stances (engine/stanceSlots.ts), so one stance
       *  ending does not take the other stance's riders with it. Absent = every stance of the shape (as before). */
      stanceId?: string }
  | { kind: 'whileAdjacent'; toId: CombatantId }
  | { kind: 'whileGrabbed'; byId: CombatantId }
  /** Update 1 (S6, condition.durationSpecial): the effect ends when an EVENT happens — "until you attack"
   *  (`attacks`, who `owner`), "or until it attacks" (who `subject`), "until the target moves" (`moves`), "until it
   *  is attacked" / "until it is hit or missed by an attack" (`attacked`), "until you use this power again"
   *  (`usesPowerAgain`, `powerName` — the power that applied it, or the one the clock names; Phase 3 marks: only a use of
   *  THAT power ends it), "until you end it as a free action" / "until you dismiss it as a minor action"
   *  (`ends` with `action` — the `EndEffect` command), "until you fall unconscious" (`unconscious`). `also` is the
   *  printed cap when the sentence has one ("until the end of the encounter or until you attack"): whichever comes
   *  first. `ownerId` is the creature whose act the owner-side events are about; `subjectId` the creature the
   *  effect sits on. Fired by `fireDurationEvent` (effects.ts) from the attack, the move, the use and the command. */
  | { kind: 'untilEvent'; event: DurationEvent; who: 'owner' | 'subject'; ownerId: CombatantId; subjectId: CombatantId; action?: 'free' | 'minor' | 'standard'; powerName?: string; also?: Duration }
  /** Coverage batch 2 (condition.durationSpecial): the effect ends when a TRIGGER EVENT happens — the clock's end is a
   *  head the trigger grammar read (`ClockTrigger`): "until you drop to 0 hit points" (`drops`), "until you use a rage
   *  power" (`usedPower` + keyword), "until an enemy hits you" (`hit` by an enemy), "until an ally within 5 squares of
   *  you misses with a melee attack" (`allyMisses`), "until it takes damage from an attack" (`takesDamage` +
   *  `fromAttack`), "until you or one of your allies attacks it" (`attacked` by the owner's side). The engine's own
   *  `matches` / `filterOk` judge the event with `anchorId` as the trigger's owner (the "you" of the head once the
   *  grammar has put it there): the effect's owner, or the creature it sits on. It ends on the event's REACTION pass —
   *  after the triggering hit, swing or damage has resolved — and never on an event of the use that applied it
   *  (`sinceAttackId`: Frozen Shackles' own hit is not "an attack" after it). Every drop to 0 hit points counts as
   *  `drops` here, a monster's death included. `also` is the rest of the clock (a word, or the next event of a list).
   *  Ended by `endTriggerClocks` (triggers.ts). */
  | { kind: 'untilTrigger'; trigger: ClockTrigger; anchorId: CombatantId; ownerId: CombatantId; subjectId: CombatantId; sinceAttackId?: string; also?: Duration;
      /** Coverage batch 2 (position clocks): the event ends the clock only when this state does NOT hold then — "until
       *  you end your turn in a square not adjacent to the target" (`adjacent`: the anchor beside `id`), "until you end
       *  your turn without hitting or missing it with an attack" (`attacked`: `id` among the anchor's attacks this turn). */
      unless?: { state: 'adjacent' | 'attacked'; id: CombatantId } }
  /** S6: the effect holds WHILE a state holds and ends when it stops — "until he or she is no longer bloodied"
   *  (`bloodied`), "until you are bloodied" (`notBloodied`), "until the mark ends" / "until it is not marked by
   *  you" (`markedBy`: the subject is marked by `byId`), "while affected by X" (`affectedBy`: a labelled condition
   *  on the subject), "while within the zone" / "while in the aura" (`inZone`: the subject's footprint touches
   *  `zoneId`, or the active aura `auraId` of `byId` — the engine's own clock for `ZoneEffects.whileInside`).
   *  Checked by `checkContingentDurations`; `also` is the printed cap. */
  | { kind: 'while'; state: WhileState | 'inZone' | 'standing'; subjectId: CombatantId; byId?: CombatantId; label?: string; zoneId?: EffectInstanceId; auraId?: string; also?: Duration;
      /** 0.8.318 (owed round, Harmonious Thunder): `standing` holds while the subject — and `pairId`, when given — is
       *  still standing (not dead, not removed, above 0 hit points); it ends at the encounter's end too. The engine's own
       *  clock for a link between two targets that lasts "until one of the targets drops to 0 hit points". */
      pairId?: CombatantId }
  | { kind: 'permanent' }
  /** 0.8.331 (Blood Apricot: "Unless the apricot has absorbed a healing surge in the past 12 hours"): a state that outlasts
   *  the fight and the short rest and ends at the next extended rest — the delve's day (ENGINE-SEMANTICS 0.8.331). */
  | { kind: 'untilExtendedRest' });

/** S6: the events an `untilEvent` clock ends on. */
export type DurationEvent = 'attacks' | 'moves' | 'attacked' | 'usesPowerAgain' | 'ends' | 'unconscious'
  /** SB1 (Discord): "This stance ends when you spend a healing surge." (Battle Fury Stance) — the
   *  surge spent is the clock's event, and a stance on such a clock outlasts the room. */
  | 'spendsSurge';
/** S6: the states a `while` clock holds on (the text's spellings; `inZone` is the engine's own). */
export type WhileState = 'bloodied' | 'notBloodied' | 'markedBy' | 'affectedBy' | 'grabbedBy'
  /** 0.8.365 (Z2): the zone `zoneId` still stands (the clock of a zone's `grants`). */
  | 'zoneStands'
  /** S7 (summon.summon): "While the summoned succubus is present" — a living creature owned by the subject with the
   *  clock's `label` stands (a summon's Symbiosis line rides it). */
  | 'companionPresent'
  /** pass69 finding 7: "until the target is no longer your quarry" (Commanding Confrontation and the quarry,
   *  oath, curse and shroud cards that print the same bound) — the clock holds while the subject carries the
   *  owner's designation. `label` names which ('quarry' | 'oath' | 'curse' | 'shroud'). */
  | 'designatedBy'
  /** Coverage batch 2 (position clocks): the subject is adjacent to `byId` — "until you aren't adjacent to it" (Word of
   *  Binding), "until he or she is no longer adjacent to you" (Rune of Unyielding Steel), "until they are no longer
   *  adjacent to you" (Warding Defense). Unlike `whileAdjacent` it takes a cap and sits in a clock list. */
  | 'adjacentTo';

/** Coverage batch 2: the event an `untilTrigger` clock ends on — a trigger head with no response of its own. */
export type ClockTrigger = Pick<TriggerDef, 'when' | 'who' | 'filter'>;

/** The clock words the grammar reads. S6 adds `stance`: "until the stance ends", "until the rage ends", "while
 *  you are in this form", "as long as the form lasts" — the clock of the stance the owner is in (`Duration.stance`),
 *  which every rider of a stance card rides. 0.8.318 (round 3): `sotnt` = until the start of the TARGET's next turn
 *  (the target's counterpart of `sont`; "At the start of the target's next turn, …" waits for it). */
/** 0.8.351 (O-CONJ-C): what provoked an opportunity attack — leaving a square (`move`), a ranged or an area attack, or
 *  an act a `provokes` condition makes provoke (`act`: standing up, an attack that does not include the condition's
 *  source, a melee or close attack; a shift under one provokes as a `move`). */
export type ProvokeWhy = 'move' | 'ranged' | 'area' | 'act';
/** 0.8.351 (O-CONJ-C): the acts a `provokes` condition names. */
export type ProvokeAct = 'standUp' | 'shift' | 'attack' | 'meleeAttack' | 'closeAttack' | 'attackNotSource'
  /** 0.8.353 (O-MOVE-HEADS): "… when shifting or teleporting" (Disorienting Strike) — a teleport provokes from the square it
   *  leaves, before the creature goes; "When the target hits or misses you …" (Bond of Foresight) — an attack that includes
   *  the condition's source as a target. */
  | 'teleport' | 'attackSource';

export type DurationWord = 'saveEnds' | 'eont' | 'sont' | 'encounter' | 'eotnt' | 'sotnt' | 'thisTurn' | 'permanent' | 'stance' | 'untilExtendedRest';

/** S6 (condition.durationSpecial): a clock the grammar reads that is not one word — an event or a state, with the
 *  printed cap beside it. `who` is symbolic ('owner' = the actor applying the effect, 'subject' = the creature it
 *  lands on) and is resolved to ids when the effect is applied. */
export type DurationRule =
  /** Coverage batch 2: `also` may be another rule — a clock LIST ("until the end of the encounter, until you move, or
   *  until you attack"): each event or state ends it, the printed word last. Phase 3 (marks): `powerName` is the power
   *  a `usesPowerAgain` clock NAMES ("until you use the wild shape power again"); "this power" leaves it unset and the
   *  engine stamps the power applying the effect (`expandDuration`). */
  | { kind: 'untilEvent'; event: DurationEvent; who: 'owner' | 'subject'; action?: 'free' | 'minor' | 'standard'; powerName?: string; also?: DurationWord | DurationRule }
  /** Coverage batch 1: `who: 'target'` — the state is the POWER's target's, whoever holds the clock. A grant the user
   *  holds that repeats "(save ends)" lasts while the target is affected by the labelled effect the same line put on it;
   *  the `grantTrigger` handler expands it (subject = the target, `byId` = the user) and keys the grant to the target. */
  | { kind: 'while'; state: WhileState; who: 'owner' | 'subject' | 'target'; label?: string; also?: DurationWord | DurationRule }
  /** Coverage batch 2: an event clock the trigger grammar read (see `Duration.untilTrigger`); `anchor` is whose event
   *  it is — 'owner' (the effect's user: "until YOU drop to 0 hit points"), 'subject' (the creature the effect lands
   *  on: "until IT takes damage from an attack") or 'target' (the use's target, whoever takes the effect: "you gain …
   *  until THE TARGET drops to 0 hit points"). */
  | { kind: 'untilTrigger'; trigger: ClockTrigger; anchor: 'owner' | 'subject' | 'target'; also?: DurationWord | DurationRule;
      /** The state that keeps the clock running at its event, said of the effect's subject or the use's target. */
      unless?: { state: 'adjacent' | 'attacked'; of: 'subject' | 'target' } }
  /** S6: the clock of the owner's stance of one SHAPE ("while you are in beast form" on a card that enters no form
   *  of its own — Bear Up); the bare word `stance` is the stance entered beside the rider. */
  | { kind: 'stanceOf'; form: 'stance' | 'rage' | 'aspect' | 'form' }
  /** 0.8.353 (O-GRAMMAR-D): the applier's sustain clock — "until the end of your next turn" on a card whose Sustain line
   *  keeps the effect going ("Sustain Standard: If the target is within 5 squares of you, the invisibility persists"). */
  | { kind: 'sustained'; action: 'minor' | 'move' | 'standard' };

/** Shorthand durations accepted inside Effect definitions; the engine
 *  expands them relative to the actor/target at application time. */
export type DurationShorthand = DurationWord | DurationRule;

/** Every condition the engine answers queries for (§3.8), plus the
 *  derived/marker states the table can put on a creature. */
export type ConditionKind =
  | 'blinded' | 'dazed' | 'deafened' | 'dominated' | 'dying' | 'grabbed' | 'helpless'
  | 'immobilized' | 'marked' | 'petrified' | 'prone' | 'restrained' | 'slowed' | 'stunned'
  | 'surprised' | 'unconscious' | 'weakened' | 'removedFromPlay'
  | 'concealed' | 'totallyConcealed' | 'cover' | 'superiorCover' | 'invisible' | 'hidden'
  | 'grantingAdvantage' | 'insubstantial' | 'phasing' | 'flying' | 'hover' | 'swarm'
  | 'running' | 'charging' | 'squeezing' | 'totalDefense' | 'secondWindDefense'
  | 'ongoing' | 'regeneration' | 'defenseBonus' | 'attackBonus' | 'attackPenalty' | 'resist' | 'vulnerable'
  | 'quarry' | 'curse' | 'oath' | 'shroud' | 'sanction' | 'aegis' | 'stance' | 'custom'
  /** Session E: "cannot take opportunity actions", "cannot shift", a suppressed trait ("loses insubstantial until …"). */
  | 'noOpportunityActions' | 'cannotShift' | 'suppressed'
  /** Schema 61: may move through enemies' squares, `data.perTurn` distinct enemies per turn (Thunder Hooves Rage). */
  | 'passThroughEnemies'
  /** Update 1 (S5, move.speedAndModes / move.forcedSpecial / move.noProvoke): "cannot teleport" (Grasp of the
   *  Obsidian Tomb); "cannot be pulled, pushed, or slid" / "can ignore being pulled, pushed, or slid"
   *  (`noForcedMove`); a move-mode speed under a clock (`moveSpeed`: `data.moveMode` + `data.value` — a fly speed
   *  rides the existing `flying` with `data.value`); "you ignore difficult terrain" under a clock; the turn's
   *  movement does not provoke (`noProvokeMove`, `data.vsId` = only from that creature). */
  | 'cannotTeleport' | 'noForcedMove' | 'moveSpeed' | 'ignoreDifficultTerrain' | 'noProvokeMove'
  /** Update 1 (S3, heal.special): "the target cannot regain hit points (save ends)" — every heal on this creature
   *  restores 0 while it lasts (temporary hit points are unaffected). */
  | 'noHealing'
  /** Update 1 (S3, damage.vulnerableResist): immunity to a damage type, or to all damage (`data.damageType`,
   *  'all' for every type) — the intake resolves to 0. */
  | 'immune'
  /** Update 1 (S3, condition.invisibleHidden): "the target gains no benefit from concealment or invisibility, nor
   *  can it become hidden" — cover, concealment and invisibility grant this creature nothing while it lasts and it
   *  cannot become hidden. */
  | 'concealmentDenied'
  /** 0.8.330 (Brilliant Thought, real-play telemetry): OTHER creatures have concealment against this one — "creatures
   *  more than 2 squares away from the target have concealment against the target", "all creatures that are not
   *  adjacent to it have concealment against it" (Sequestering Veil), "any ally more than 1 square away from the
   *  target has concealment against it" (Cloud Mind). The holder's melee and ranged attacks take the concealment
   *  penalty against the creatures `data` names (`concealedBeyond`, `concealedSide`, `concealedTotal`). These had
   *  compiled as the TARGET being concealed — the party's attacks penalised, the card turned around. */
  | 'attacksConcealed'
  /** A timed bonus/penalty carried as a condition (`data.modifiers`): "+2 power bonus to damage rolls until eont". */
  | 'modifier'
  /** Update 1 (S6, condition.custom): a named restriction the engine enforces (`data.forbids`, `data.text` the
   *  printed words) — "cannot stand up (save ends)", "cannot take move actions", "cannot fly", "cannot gain
   *  combat advantage", "cannot spend action points", "cannot be marked", "doesn't benefit from resistances". */
  | 'restricted'
  /** S6 (stance.aura): an aura granted for a while ("You activate an aura 1 that lasts until the end of the
   *  encounter") — the condition's clock keeps `data.auraId` on `passives.auras`; ending it takes the aura off. */
  | 'aura'
  /** 0.8.351 (O-CONJ-C): an act of this creature that the rules do not make provoke does so while this lasts —
   *  "Until the end of your next turn, the target provokes opportunity attacks whenever it stands up" (Conquering Blow),
   *  "… from you when it shifts" (Weapon Master's Strike), "whenever the target shifts or makes an attack that does not
   *  include you as a target, it provokes an opportunity attack from you" (Warning Strike). `data.provokes` names the
   *  acts and from whom (engine/provokingActs.ts). */
  | 'provokes';

/** S6 (condition.custom): what a `restricted` condition forbids. Each is enforced at one point of the engine:
 *  `standUp` (StandUp refused), `moveActions` / `standardActions` / `minorActions` / `actions` (the budget at
 *  the start of the turn and the legality of the verb), `immediateActions` (`canTakeImmediate`), `attacks`
 *  (Attack refused), `fly` (a fly move refused), `gainCA` (`combatAdvantage` never grants it to this attacker),
 *  `actionPoints` (SpendActionPoint refused), `dailyPowers` / `encounterPowers` (a use of that usage refused),
 *  `beMarked` (`applyMark` refuses), `mark` (this creature's marks land nowhere), `resistances` (the intake
 *  ignores this creature's resistances), `walkOrRun` (only a shift or a crawl), `charge`, `run`. */
export type Restriction = 'standUp' | 'moveActions' | 'standardActions' | 'minorActions' | 'immediateActions' | 'actions'
  | 'attacks' | 'fly' | 'gainCA' | 'actionPoints' | 'dailyPowers' | 'encounterPowers' | 'beMarked' | 'mark' | 'resistances'
  | 'walkOrRun' | 'charge' | 'run'
  /** 0.8.330 (Unfettered Hunger): "you cannot spend healing surges to regain hit points" — a heal that would have the
   *  creature spend a surge (a leader heal, second wind, a potion) restores nothing and spends nothing; healing
   *  that spends no surge still lands. */
  | 'spendSurges'
  /** 0.8.331 (Holy Symbol Expertise, Wildrunners): "your enemies cannot gain combat advantage against you" — this
   *  creature grants its enemies no combat advantage, unless it laid the grant on itself (`combatAdvantage`). */
  | 'grantCA'
  /** 0.8.331 review (fix-grammar-1003 #3 — Form of the Chimera "flanking enemies don't gain combat advantage against you",
   *  Sleeper Awakens "enemies cannot gain combat advantage against you by flanking"): no enemy flanks this creature;
   *  every other source of combat advantage still counts (`combatAdvantage`). */
  | 'beFlanked';

/**
 * 0.8.351 (O-REROLL-A — the granted-trigger model): how a granted trigger (`Effect grantTrigger`, carried as a `custom`
 * condition) is spent. One shape for every grant that is not a card on the bar:
 *  - `once`     answers until it is used (`count` times, default 1) or its clock ends — "can reroll one attack roll before
 *               the start of your next turn" (Second Chances), "Once before the end of the encounter, you can … force an
 *               enemy … to reroll an attack roll" (Mark of Six Fingers);
 *  - `standing` answers every matching event until its clock ends — "you can reroll each attack roll you make before the
 *               end of your turn" (Hunter's Action), "must reroll any successful attack it makes while affected by your
 *               curse" (Accursed Shroud);
 *  - `nextRoll` is spent by the NEXT matching roll whether the holder answers it or not — "reroll your next attack roll
 *               that misses" (Guided Action: `spentBy 'miss'`), "his or her next attack roll against the target"
 *               (Allied Accuracy: `spentBy 'anyRoll'`, a hit spends it too).
 * The clock is the effect's `duration` (end of turn, of the next turn, of the encounter, while a curse holds); the scope
 * is the effect's `who` (the user, a chosen ally, each ally in range, the user holding a trigger on an enemy's roll).
 */
export interface GrantUse {
  uses: 'once' | 'standing' | 'nextRoll';
  /** once: how many answers ("two different attack rolls" → 2). */
  count?: number;
  /** nextRoll: which roll spends it — any matching attack roll, or only one that misses as it stands. Default 'miss'. */
  spentBy?: 'anyRoll' | 'miss';
}

/** 0.8.351 (O-REROLL-A): a grant's state on its condition — what is left, and the replayable record of each use. */
export interface GrantedTriggerState extends GrantUse {
  /** once: answers left. */
  left?: number;
  /** Spent: it answers nothing more; the condition is ended at the next sweep (`engine/grantedTriggers.ts`). */
  spent?: boolean;
  /** Who granted it (the user of the power or the feature's owner). */
  grantedBy?: CombatantId;
  /** Each time it answered, passed (a next-roll grant the holder let go) or was handed back (an answer the roll's
   *  settlement found needless) — in order, with the round and the attack. */
  log: Array<{ how: 'used' | 'passed' | 'handedBack'; round: number; attackId?: string }>;
}

/**
 * 0.8.351 (O-GRAMMAR-C item 3): a rule a marker puts on the creature that carries it, made by the engine with a roll or a
 * spend (engine/oGrammarCEngine.ts):
 * - `rollTwiceVs` (Prophesied Strike: "The next time you or an ally attacks the target before the end of your next turn, the
 *   attacker rolls a d20 twice and uses either result"): the next attack roll against the holder by the marker's source or
 *   an ally of it rolls two dice and keeps the higher; that attack spends the marker.
 * - `saveContest` (Inevitable Winter: "When the target saves against any effect, you can roll a d20. If your roll is higher
 *   than the target's save, the target instead fails the saving throw"): each successful save the holder makes, the
 *   source rolls the die; higher than the save's total turns it into a failure.
 * - `critOmen` (Arrow of Ill Omen: "when that ally hits the target but does not score a critical hit, you roll a d20. If you
 *   roll a 15 or higher, that attack becomes a critical hit, and this effect ends"): a non-critical hit on the holder by
 *   the named ally (`allyId`; any ally of the source when absent) — the source rolls; at `min` or higher the hit is a
 *   critical hit and the marker ends.
 */
/** 0.8.353 (O-GRAMMAR-E item 1): a roll-table row's answer to the event a granted trigger fired on — "you gain total concealment
 *  against that attack" (the attacker's roll takes the -5 of total concealment against the holder), "the enemy gains a +10 power
 *  bonus to the attack's damage roll (if any) against you" (`damageBonus`), "you take only half damage" / "you take double
 *  damage", "the attack hits but is not a critical hit" (`critToHit`). */
export interface RowAnswer {
  totalConcealment?: true;
  damageBonus?: number;
  halveDamage?: true;
  doubleDamage?: true;
  critToHit?: true;
}

export interface ChanceMark {
  rollTwiceVs?: true;
  saveContest?: { die: number };
  critOmen?: { die: number; min: number; allyId?: CombatantId };
}

export interface ConditionData {
  /** 0.8.365 (Z2): a `resist` condition that answers an attack's damage of these kinds only (`Effect resist.vsKinds`). */
  vsKinds?: AttackKind[];
  /** 0.8.365 (Z2 — Temporal Strike: "insubstantial against opportunity attacks", "… against attacks that target Reflex"): a
   *  `custom` condition — the holder takes half damage from an attack this matches (opportunity: an opportunity attack; vs:
   *  the attack's defense). */
  halvesVs?: { opportunity?: true; vs?: DefenseKey[] };
  /** 0.8.365 (lane Z3): vulnerable: "or increase its vulnerability by 10" (`Effect vulnerable.increase`). */
  vulnIncrease?: true;
  /** 0.8.365 (Z2 — Ironborn Spirit: "can negate being pulled, pushed, or slid"): a `custom` condition — a push, pull or slide
   *  an enemy of the holder makes on it is negated (the holder's evident choice). */
  negatesForced?: true;
  /** 0.8.351 (O-CONJ-C): a `provokes` condition — the acts that provoke while it lasts and from whom ('source' = the
   *  creature that laid it, 'sourceAllies' = its allies, 'sourceAndAllies', 'any' = every enemy as the rules have it). */
  provokes?: { acts: ProvokeAct[]; from: 'any' | 'source' | 'sourceAllies' | 'sourceAndAllies'
    /** 0.8.353 (O-MOVE-HEADS — Viper's Strike, Ghesh, Gharash Vren: "from an ally of your choice"): ONE ally of the source,
     *  the source's pick at the moment the act provokes (engine/provokingActs1106.ts). */
    | 'allyOfChoice'
    /** 0.8.353 (Blackstar Prowler: "from adjacent blackstar prowlers"): the creatures adjacent to it whose name holds `named`. */
    | 'adjacentNamed';
    /** 0.8.353: the name `adjacentNamed` reads (lowercase). */
    named?: string;
    /** 0.8.353 (the Reaving Axe feats: "the FIRST time it stands up"; Blackstar Prowler: "When the target stands up"): the
     *  condition ends once the act has provoked. */
    once?: boolean;
    /** 0.8.353 (Fell the Foe: "from you if you are adjacent to the target"): only a taker adjacent to the creature. */
    adjacentOnly?: boolean;
    /** 0.8.353 (Thug's Trick: "enemies you flank provoke opportunity attacks from you if they shift"): the condition sits on
     *  the TAKER — the creatures it flanks provoke from it (`holder`); it never makes its holder's own acts provoke. */
    holder?: 'flanked';
    /** 0.8.353: an `allyOfChoice` pick the source's seat made — the ally, at the provoking creature's square. */
    picked?: { allyId: CombatantId | null; at: string };
    /** 0.8.353: the `allyOfChoice` window opened at this square (a lapse then lets the engine pick). */
    askedAt?: string;
  };
  /** 0.8.348 (D-WEAPONS — Lightning / Frost Weapon: "All damage dealt by this weapon is lightning damage. Another free
   *  action returns the damage to normal."): while this condition lasts, damage dealt with the weapon named `item` is of
   *  type `to` (engine/damageRetype.ts). The item's own power puts it on and takes it off. */
  /** 0.8.353 (B-HYB3, Poison Use: "An item can benefit from the effects of only one assassin poison at a time"): this
   *  coating is an assassin poison on the weapon named `item` (engine/assassinPoisons1106.ts). */
  assassinPoison?: { item: string };
  retype?: { item: string; to: string } & RetypeScope & {
    /** 0.8.351 (O-WEAPONS): a "next attack" retype is stamped with the attack it was spent on when that use begins. */
    attackId?: string };
  /** 0.8.351 (O-WEAPONS — Master's Blade): the holder may keep `slots` stances up while it wields `item`. */
  stanceSlots?: { slots: number; item: string };
  /** Schema 61: `passThroughEnemies` — distinct enemies' squares the creature may cross per turn. */
  perTurn?: number;
  /** 0.8.348 (D-GRAMMAR item 8): a `custom` condition that grants its holder a trait while it lasts (`traitActive`). */
  grantsTrait?: TraitKey;
  /** 0.8.351 (O-GRAMMAR-B item 1, Underfoot Hustle): the trait is the ONE shift's that granted it — it ends when that
   *  shift's walk ends (or is not taken), so a later shift the same turn crosses no enemy (engine/oGrammarBEngine.ts). */
  oneShift?: boolean;
  /** 0.8.351 (O-GRAMMAR-B item 3): a marker on the user that a parent card's window for its child is open — "Until the
   *  end of your next turn, you can use the Echoing Boom Attack power" (`self.powerActive` reads it; oGrammarBEngine.ts). */
  powerWindow?: { child: string; holds?: ConditionKind[]; qualifier?: string; /** the marks the parent had just placed (a mark carries no card name) */ markIds?: string[];
    /** 0.8.353 (O-GRAMMAR-E item 7): the parent's target when it was used (a qualifier "against the target" / "if the primary
     *  target is within 5 squares of you" is judged against it), and each use of the child while the window stood (round, turn)
     *  — "once", "once per round", "once per turn" are judged from them. */
    targetId?: CombatantId; uses?: Array<{ round: number; turn: string | null }> };
  /** 0.8.351 (O-ITEMS — Nightmare's Unseeing Stance: "gain blindsight 5"): the range of a sense `grantsTrait` names
   *  (geometry.ts `grantedSenseRange`). */
  senseRange?: number;
  /** 0.8.351 (O-ITEMS — Armor of Adaptable Resistance: "The armor's resistance changes to match that damage type until the
   *  end of the encounter"): while this `custom` condition lasts, the holder's STANDING resistances of `value` to these
   *  types (the armor's own, stamped from its creation pick) do not apply (engine/effects.ts `standingResistEntries`). */
  suppressStandingResist?: { value: number; types: string[] };
  /** 0.8.351 (O-ITEMS — Brand of Death's Gate): the power whose once-a-day refund was taken (`untilExtendedRest`). */
  dailyRefundOf?: PowerId;
  /** 0.8.351 (O-ITEMS — Gloves of Ice): the property the owner's item `item` is switched to (`Predicate 'self.itemMode'`). */
  itemMode?: { item: string; mode: string };
  /** 0.8.351 (O-GRAMMAR-C item 3): a marker's rolled rule on its HOLDER (`ChanceMark`, engine/oGrammarCEngine.ts). */
  chanceMark?: ChanceMark;
  /** 0.8.353 (O-GRAMMAR-D): the `sustainUse` marker — the use its Sustain line keeps up: the card and the use's targets. */
  sustainUse?: { powerId: PowerId; targetIds: CombatantId[] };
  /** S6 (condition.custom): what a `restricted` condition forbids; `text` keeps the card's words for the panel. */
  forbids?: Restriction[];
  /** 0.8.351 (O-FLIGHT): a `restricted` condition that caps the holder's fly speed ("while any flying enemy is within
   *  10 squares of you, its fly speed is 1" — Form of the Starmetal Warrior). `flySpeedOf` takes the lowest cap. */
  flyCap?: number;
  /** 0.8.351 (O-FLIGHT-B): a `restricted` condition that halves the holder's fly speed ('halve the target's fly speed until
   *  the end of your next turn' — Skyrender Weapon). */
  flyHalve?: true;
  /** 0.8.351 (O-FLIGHT-B): the condition counts only while its holder is flying ('You have concealment while flying or
   *  hovering' — Dustwalk). Read by `hasAgainst`. */
  whileFlying?: true;
  /** 0.8.351 (O-FLIGHT-B): on the holder, until the clock ends — 'any attack that hits a flying creature within 10 squares
   *  of you also forces that creature to gently fall 10 squares' (Orb of Indisputable Gravity; engine/flightB1105.ts). */
  gravityWell?: { radius: number; squares: number };
  /** 0.8.351 (O-FLIGHT-B): a `restricted` (no fly) condition an aura put on a creature that started its turn in it — it
   *  ends when the creature starts a turn outside that aura (Earth-Binder; engine/flightB1105.ts). The aura's label. */
  groundedByAura?: string;
  /** 0.8.351 (O-FLIGHT-B): squares taken off every fall's distance for its damage ('treat the distance you fall as being
   *  20 feet shorter' — Treetop Lurker). */
  fallShorter?: number;
  /** 0.8.353 (O-FLIGHT-C — Mighty Leap: "you can make an Athletics check instead of an Acrobatics check to reduce falling
   *  damage"): the skill the reduce-falling-damage check may be made with (the better of it and Acrobatics; engine/falling.ts). */
  fallCheck?: string;
  /** 0.8.353 (O-FLIGHT-C — Tree Runner: "you can jump down a number of squares equal to your speed without having to make an
   *  Acrobatics check to reduce falling damage"): a drop the creature makes on its own move of no more than its speed deals
   *  no falling damage and it lands standing. */
  jumpDown?: 'speed';
  /** An attack restriction limited to these attack kinds; vsId limits its target. */
  restrictedAttackKinds?: AttackKind[];
  /** S6 (condition.markMulti): conditions this creature cannot be given while it lasts ("you cannot be marked or
   *  slowed until the end of your next turn" — the mark half is `forbids: ['beMarked']`, the slow half this). */
  immuneTo?: ConditionKind[];
  /** S6 (condition.custom): the printed name of a labelled effect ("the target is affected by your shade venom
   *  (save ends)") — `custom` with `label`; "while affected by shade venom" finds it by this. */
  label?: string;
  /** 0.8.351 (V-TABLE-B): a campaign table's condition the engine has no rule for, carried into an engine run as a NOTED
   *  `custom` chip (the seat and the DM see it; nothing is applied) — the table's own condition id, so End writes it back
   *  to the token or sheet it came from. */
  tableCarry?: string;
  /** S6 (stance.aura): the id on `passives.auras` an `aura` condition keeps alive. */
  auraId?: string;
  /** S6 (stance.entry): the stance's shape — a rage ends the other rages, a form is left by using its power again. */
  form?: 'stance' | 'rage' | 'aspect' | 'form';
  /** 0.8.305 (tracker O1X8hR67zWWkVH9Irx4f): this form IS a beast form — the druid in it counts as in beast
   *  form for every beast-form power, talent and defense profile (`inBeastForm`). Stamped from the entering card's
   *  BEAST FORM keyword ("Form of the Primeval Bear": Beast Form, Implement, Primal), which is what the printed
   *  keyword means; Wild Shape's own "beast" stance is the same thing by its label. */
  beastForm?: boolean;
  /** 0.8.330 (WsWmnyiuDTrt46rdx9X6 8a): a form its own power leaves again (`Effect.stance.toggle` — Wild Shape's "or
   *  vice versa"). It has no clock but that power, so it outlasts the fight and the short rest (`keptPastTheFight`). */
  toggle?: boolean;
  /** S6 (stance.regeneration): "regeneration 5 while you are NOT bloodied" (Strength of Ayrkashna, Wings of Angels). */
  whileNotBloodiedOnly?: boolean;
  /** 0.8.331 (Trollskin Armor: "If you take acid or fire damage, the regeneration is suppressed until the end of your next
   *  turn"): damage of one of these types suppresses this regeneration at the holder's next turn start. */
  unlessDamageType?: string[];
  /** S6 (condition.endOrTransfer): a modifier on the saving throws made against THIS effect ("saving throws made
   *  to end the effect take a −2 penalty", "takes a −2 penalty to its next saving throw against this effect" —
   *  `saveModOnce` spends it on the next roll); `failNextSave` = the next save against it fails outright. */
  saveMod?: number;
  saveModOnce?: boolean;
  failNextSave?: boolean;
  /** ongoing: amount + type. regeneration: amount, whileBloodiedOnly. */
  amount?: number;
  damageType?: string;
  /** pass69 (report wYR8UhPOKysFkfPyoTG5): a vulnerability limited to the attacks the card names. */
  scope?: VulnerableScope;
  whileBloodiedOnly?: boolean;
  /** defenseBonus/attackBonus/attackPenalty/resist/vulnerable. */
  value?: number;
  which?: DefenseKey[] | 'all';
  bonusType?: string;
  /** 0.8.330 (Withering Weapon, Desiccating Weapon): a cumulative defense penalty — a second one from the same source
   *  deepens this one (one condition, one save ends the whole of it) instead of standing beside it. */
  cumulative?: boolean;
  /** grabbed: escape DCs override (default = grabber's Reflex/Fortitude). */
  escapeVs?: { acrobatics: number; athletics: number };
  /** grabbed: range of the initiating power/effect (RC231). */
  grabRange?: number;
  /** 0.8.353 (O-CONJ-D): the conjuration that holds this grab (Tentacles of Cryonax — "the tentacle … the target is grabbed"). */
  heldByConjurationId?: string;
  /** custom: the text the engine could not automate (fail-loud). */
  text?: string;
  /** 0.8.318 (round 3): a custom marker whose clock's aftereffect IS the effect — "At the start of the target's next
   *  turn, you slide the target 2 squares." It runs, under the power's name, when the clock ends. */
  pendingEffect?: boolean;
  /** custom (S1): a trigger granted for the condition's duration (`grantTrigger`). */
  trigger?: TriggerDef;
  /** custom (0.8.351, O-REROLL-A): the grant's spend state — see `GrantedTriggerState`. */
  grant?: GrantedTriggerState;
  /** custom (S4, resource.actionEconomy): the id of the temporary power this condition's clock keeps on
   *  the subject's bar (`Effect.grantedAction`); ending the condition takes the power off the bar. */
  grantedPowerId?: PowerId;
  /** shroud stacks (assassin). */
  stacks?: number;
  /** marked: feature that punishes ('combatChallenge', 'divineChallenge', 'aegisShielding', …). */
  markFeature?: string;
  /** stance: modifiers it grants. */
  modifiers?: Modifier[];
  /** 0.8.330 (Battlemind aspects): stance — the augmentations it grants its owner's augmentable at-wills (`GrantedAugment`). */
  grantAugments?: GrantedAugment[];
  /** 0.8.330 (`attacksConcealed`): only creatures MORE than this many squares from the holder have the concealment;
   *  `concealedSide` = only the condition source's allies ('allies', the source excluded) or its side ('side');
   *  `concealedTotal` = total concealment rather than partial. */
  concealedBeyond?: number;
  concealedSide?: 'allies' | 'side';
  concealedTotal?: boolean;
  /** attackPenalty/attackBonus scope. */
  vsId?: CombatantId | null;
  /** 0.8.353 (O-GRAMMAR-E item 1 — Dark Invocation's total concealment "against that attack"): the attack this condition is
   *  about; it ends when that attack is resolved (`engine/oGrammarEEngine.ts endAttackScoped`). */
  attackScoped?: string;
  /** 0.8.353 (O-GRAMMAR-E item 3 — Shadow Mire): the zone that holds this creature for the rest of its turn. */
  heldInZone?: string;
  /** 0.8.348 (D-SIGHT): a `hidden` mark's Stealth check total — what an active Perception check (`Search`) opposes. */
  stealth?: number;
  /** Update 1 (S5): `moveSpeed` — which mode the speed in `value` belongs to. */
  moveMode?: 'climb' | 'swim' | 'burrow' | 'teleport';
  /** 0.8.317 (round 2): a `hover`/`flying` that ends lands its creature unhurt ("When this flight ends, you descend
   *  to the ground, taking no falling damage"); `altitudeLimit` is a printed ceiling of its own ("You have an altitude
   *  limit of 4"). */
  softLanding?: boolean;
  altitudeLimit?: number;
  /** 0.8.317 (round 2, review): a sustained levitation's move per sustain, in squares up or down (Levitate's 3). */
  sustainRise?: number;
  /** S3: the same scope named symbolically before the engine has an id — "you are invisible TO THE TARGET",
   *  "a +2 bonus to AC against THE TARGET's attacks". Resolved to `vsId` when the condition is applied. */
  vsWho?: 'target' | 'triggering' | 'source';
  /** noOpportunityActions: restrict attacks only, leaving nonattack opportunity actions available. */
  opportunityAttacksOnly?: boolean;
  /** S3 (defenseBonus/attackBonus/save): the bonus counts only against attacks this filter matches. */
  against?: AttackFilter;
  /** Keywords of the effect that applied the condition (charm, fear, poison …)
   *  so "+5 to saves vs charm" can find it. */
  keywords?: string[];
  /** suppressed: which trait is switched off while this lasts. */
  trait?: TraitKey;
  /** grantingAdvantage scope: only this creature / this side gets the CA. */
  toId?: CombatantId | null;
  toSide?: Side | null;
  /** attackBonus/defenseBonus consumed by the first attack it applies to (Aid Another). */
  oneUse?: boolean;
  /** S3 (damage.ongoingSpecial): `ongoingChange` said the subject cannot save against this effect on its next
   *  turn ("it can't make a saving throw against the ongoing damage on that turn"); the save is skipped once
   *  and the flag clears. */
  noSave?: boolean;
}

export interface ConditionInstance {
  id: EffectInstanceId;
  kind: ConditionKind;
  /** Who applied it (the marker, the grabber, the ongoing's source). */
  sourceId: CombatantId | null;
  /** Power/feature that applied it (display + dedupe). */
  sourceLabel?: string;
  duration: Duration;
  data?: ConditionData;
  /** Round/turn the effect landed (for once-per-turn logic). */
  appliedRound?: number;
  /** For turn-relative durations: has the owner's next turn started yet?
   *  (Effects that land on the owner's own turn last through the NEXT one.) */
  armed?: boolean;
}

// ── Modifiers and predicates (§3.5) ───────────────────────────────────────

export type ModifierApplies = 'attack' | 'damage' | 'defense' | 'skill' | 'save' | 'speed' | 'initiative' | 'critRange' | 'healing'
  /** 0.8.353 (O-ITEMS2 — Nimble Shoes: "When you would make an Athletics check, you can make an Acrobatics check instead"):
   *  a check of `skill` may be made with `insteadSkill` (the better of the two is rolled; `value` is ignored). */
  | 'skillInstead'
  /** Session E: replaces the wielded weapon's damage die size (`value` = the new die, e.g. 6 for Rogue Weapon Talent's shuriken). */
  | 'damageDie'
  /** Update 1 (S1): the attack is rolled twice and the higher die kept when the predicate holds ("roll twice and use
   *  either result"); `value` is ignored. */
  | 'rollTwice'
  /** Update 1 (S3, damage.weaponDieOrCrit): attacks made BY the owner score a critical hit on a natural roll of
   *  `value` or higher ("you can score a critical hit on a roll of 17-20" → 17). `critRange` already existed for the
   *  same meaning on the sheet; the LOWEST value from any source wins. */
  // ('critRange' above is the owner's own crit range.)
  /** Update 1 (S3): attacks made AGAINST the owner score a critical hit on a natural roll of `value` or higher
   *  ("any attack against you can score a critical hit on a roll of 19-20"). */
  | 'critRangeVsMe'
  /** Update 1 (S3): a damage die that rolls `value` or less is rerolled until it does not — the brutal rule
   *  ("you can reroll any damage die that has a result of 1 or 2" → 2). */
  | 'damageDieMin'
  /** Update 1 (S3, attack.rollBonusOnThis): the owner's attacks ignore cover — `value` 1 = partial cover,
   *  2 = superior cover as well. The cover attack penalty is not applied at that level or below. */
  | 'ignoreCover'
  /** Update 1 (S3, attack.rollBonusOnThis): the owner's attacks ignore concealment — `value` 1 = concealment,
   *  2 = total concealment as well. */
  | 'ignoreConcealment'
  /** 0.8.330 (Masterful Spiral, Aspect of Majesty, the warden guardian forms): "your (melee) reach increases by 1" —
   *  squares added to the reach of the owner's melee attacks the predicate admits ("with melee touch attacks" =
   *  melee attacks without the Weapon keyword). Reach only: opportunity attacks stay adjacent (RC p.246). */
  | 'reach'
  /** 0.8.331 (Fierce Thrasher Form, Tactical Adept): squares added to the distance of the owner's own pushes, pulls and
   *  slides (`Modifier.forcedMoves` names which) made by the powers the predicate admits. */
  | 'forcedDistance'
  /** 0.8.344 (SsOeLwRvZhOICiNhVotn #4 — Ring of Giants: "Gain a +2 bonus to critical hit damage per
   *  enhancement bonus of the weapon you wield"): damage added to the owner's CRITICAL hits only, beside the critical
   *  dice (attack.ts `critExtras`); `perEnhancement` multiplies it by the wielded weapon's enhancement bonus. */
  | 'critDamage'
  /** 0.8.349 (D-ITEMS — Ring of the Radiant Storm: "When you hit an enemy with a lightning or radiant power and deal damage
   *  to it, you can roll the damage twice and use either result"): the hit's damage roll is made twice and the higher kept
   *  (the user's evident choice) when the predicate holds; not on a critical hit (maximized). `value` is ignored. */
  | 'damageRollTwice'
  /** 0.8.349 (D-ITEMS — Feybread Biscuit: "regain an extra 1 hit point whenever you spend a healing surge"): hit points the
   *  OWNER regains on top of any heal it spends a healing surge for. */
  | 'surgeHealing'
  /** 0.8.349 (D-ITEMS — Eladrin Boots: "Add 2 to the maximum range of any teleport you make (other than that provided by
   *  these boots)"): squares added to the owner's own teleports, except one the item named by `source` provides. */
  | 'teleportDistance'
  /** 0.8.351 (O-REROLL-A — Wild Elf Luck "+1d4 bonus to the reroll", Bowstring of Accuracy, Boon of Kukulkan, Fluttering
   *  Leaf Style's Nimble Strike line): a bonus to the owner's ATTACK REROLL — `value` (and `dice`) added to the new roll
   *  only, when the reroll is made by one of `rerollBy` (the answering card's name, lowercase; absent = any reroll) of an
   *  attack made with one of `rerolledPower` (absent = any), and the predicate holds as the reroll is made
   *  (`engine/grantedTriggers.ts rerollRiderBonus`). */
  | 'reroll'
  /** 0.8.351 (O-GRAMMAR-B item 2 — Moving Perfection: "when you shift, you can shift 1 extra square"; Swift Predator:
   *  "whenever you shift, you can increase the distance by 1 square"): squares added to every shift the owner makes —
   *  the move action's shift and a power's (engine/movement.ts `shiftDistanceBonus`). */
  | 'shiftDistance'
  /** 0.8.351 (O-ITEMS — Nightmare's Keen Senses augmented: "you gain combat advantage for this attack"): the owner has
   *  combat advantage on the attacks the predicate admits; with `oneUse` it is spent by the next such attack roll. */
  | 'combatAdvantage'
  /** 0.8.351 (O-ITEMS — Gloves of Ice: "your cold attacks ignore 10 of the target's resistance to cold"): the target's
   *  resistance to `damageType` counts `value` less against the owner's damage of that type (never below 0) — a partial
   *  `ignoreResist`. Read where the damage lands (engine/effects.ts `damageIntakeOf`). */
  | 'resistPierce'
  /** 0.8.365 (Z2 — Wizard's Wrath: "they lose all immunities and resistances against your attacks"): the owner's attack
   *  damage ignores the target's resistances and immunities while the predicate holds. */
  | 'ignoreResist'
  /** 0.8.365 (Z2 — Empowered Arsenal: "their melee attacks ignore the insubstantial quality"): the target's insubstantial
   *  halving does not apply to the owner's attack damage while the predicate holds. */
  | 'ignoreInsubstantial';

/**
 * Update 1 (S3): which attacks (or effects) a scoped bonus, penalty or resistance answers
 * (`condition.defenseVsType`: "+4 bonus to AC against opportunity attacks", "+2 to saving throws against fear
 * effects", "a +2 power bonus to AC against the target's attacks"). EVERY named field must match the incoming
 * attack; an absent field constrains nothing, so `{}` matches everything. The engine reads it where it stacks
 * defenses and save bonuses; a filter it cannot evaluate is treated as not matching (fail closed, never silently
 * granting the bonus).
 */
export interface AttackFilter {
  /** "against melee attacks", "against ranged and area attacks". */
  attackType?: AttackKind[];
  /** "against opportunity attacks". */
  opportunity?: boolean;
  /** 0.8.295: "against opportunity attacks you provoke by making a ranged attack" (Hunter Fighting Style) — what
   *  PROVOKED the opportunity attack, not the kind of the opportunity attack itself (always melee). */
  provokedBy?: 'move' | 'ranged' | 'area';
  /** Keyword or damage-type words the attack/effect must carry ("against fear effects", "against fire attacks"). */
  keyword?: string[];
  /** "against undead", "against dragons". */
  creatureType?: string[];
  /** "against the target's attacks" / "against that attack": only attacks made by the creature the effect was
   *  about — the power's target, or the triggering creature. */
  from?: 'target' | 'triggering' | 'source';
  /** 0.8.309 (Battle Chant): the other direction — only attacks made AGAINST one named creature ("a +2 power
   *  bonus to attack rolls AGAINST THAT ENEMY", after a sentence that chose it). `from` names who SWINGS; this
   *  names who is SWUNG AT. Both resolve to the condition's `vsId` when the effect lands — which is what the
   *  runtime already tests on an outgoing attack modifier (`vsId` is the creature at the other end of the
   *  exchange) — so an unresolved one grants nothing, exactly as `from` does. */
  vsCreature?: 'target' | 'triggering' | 'source';
  /** 0.8.365 (Z2 — Grace of the Masked Lord: "all defenses against traps"): only a trap's attack (its attacker is an object). */
  trap?: boolean;
  /** 0.8.348 (D-LEADERS, Level 10 Elderboy Feature: "a +2 power bonus to all defenses against allies' attacks"): only an
   *  attack made by an ally of the defender. Judged on a defense only (the defender is known there); elsewhere it fails
   *  closed. */
  byAlly?: boolean;
  /** Coverage batch 4: 'source' (in `from` or `vsCreature`) is the creature that applied the effect — "the target takes
   *  a -2 penalty to attack rolls AGAINST YOU", "a -2 penalty to all defenses against YOUR ATTACKS". It lands as the
   *  condition's `vsId` like the other two. */
}
export type ModifierType =
  | 'power' | 'feat' | 'item' | 'enhancement' | 'proficiency' | 'racial' | 'shield' | 'armor'
  | 'untyped' | 'circumstance' | 'morale' | 'insight' | 'implement';

/** The closed predicate grammar. Anything the data cannot express is
 *  `{ kind: 'manual', label }` and surfaces as a tri-state toggle. */
export type Predicate =
  | { kind: 'always' }
  | { kind: 'manual'; label: string;
      /** 0.8.317 (E1 fix round): a manual part the grammar UNDERSTOOD — a state the seat switches in play ("Manifesting
       *  stormsoul") — so the seat is offered its toggle even when it sits inside a scope. A manual part without this
       *  flag is a scope the grammar could not read: nested, it offers no toggle (a whole-predicate manual still does). */
      toggle?: boolean }
  | { kind: 'and'; all: Predicate[] }
  | { kind: 'or'; any: Predicate[] }
  | { kind: 'not'; p: Predicate }
  | { kind: 'attackType'; any: AttackKind[] }
  | { kind: 'weaponGroup'; any: string[]; /** 0.8.351 (O-TRAITS, Bladestorm Technique's "an off-hand light blade"): the weapon in THIS hand is of the group, whatever the attack is made with. */ hand?: 'main' | 'offHand' }
  | { kind: 'keyword'; any: string[] }
  | { kind: 'usage'; any: Array<'atWill' | 'encounter' | 'daily'> }
  | { kind: 'vsDefense'; any: DefenseKey[] }
  | { kind: 'basic'; which?: 'melee' | 'ranged' }
  | { kind: 'target.has'; condition: ConditionKind }
  | { kind: 'target.isBloodied' }
  /** 0.8.330 (Open the Gate of Battle): "if it was at full hit points when you hit it" — judged against the target's hit
   *  points as they stood before the hit's damage (`EvalContext.targetHpBefore`) when a hit rider asks, else as they are. */
  | { kind: 'target.atFullHp' }
  /** 0.8.311 (Iron Resurgence): "must … have at least two healing surges remaining". */
  | { kind: 'target.surgesAtLeast'; count: number }
  /** The current target is an enemy of the acting creature. */
  | { kind: 'target.isEnemy' }
  | { kind: 'target.isolated' }
  /** 0.8.341 (Cruel Cut Style's Cleave): no creature of the TARGET's side other than itself is adjacent to it — "no other
   *  enemies are adjacent to the target", read from the attacker's side of the table (the attacker and its own allies may
   *  stand beside it; `target.isolated` counts them too). */
  | { kind: 'target.noAlliesAdjacent' }
  | { kind: 'target.grantsCA' }
  /** Update 2 (C5 — Defensive Advantage, PHB p.203: "When you have combat advantage against an enemy, you gain a +2
   *  bonus to AC against that enemy's attacks"): the owner has combat advantage against the creature at the other end
   *  of the exchange. On a DEFENSE modifier that creature is the attacker, and the engine derives it there (the
   *  conditions on the attacker that grant it, the owner flanking it; "must see target" applies). On the owner's own
   *  attack it is the attack's own combat advantage (`target.grantsCA`). */
  | { kind: 'self.advantageOver' }
  | { kind: 'target.markedByMe' }
  | { kind: 'target.grabbedByMe' }
  | { kind: 'target.designated'; which: 'quarry' | 'curse' | 'oath' | 'shroud' }
  | { kind: 'target.creatureType'; any: string[] }
  | { kind: 'target.size'; any: CreatureSize[] }
  | { kind: 'self.has'; condition: ConditionKind }
  /** 0.8.351 (O-ITEMS — Gloves of Ice: "Choose one: … You can switch between properties as a minor action"): the owner's
   *  item `item` is set to property `mode` (a `custom` condition `data.itemMode`); `isDefault` = the mode it is in when no
   *  switch has been made (the first printed). */
  | { kind: 'self.itemMode'; item: string; mode: string; isDefault?: boolean }
  | { kind: 'self.bloodied' }
  /** SB1: the actor is grabbing at least one creature — "The brohg pushes one creature grabbed by it 10 squares"
   *  is a power a monster can only use while it holds someone (Hurl Away; before, it fired on every use). */
  | { kind: 'self.grabbing' }
  /** S2a: `handFree` = one weapon in one hand and nothing in the other; `twoWeapons` = a weapon in each hand (the
   *  off-hand is not a shield); `oneHanded` = the main weapon is not two-handed; `unarmed` = no weapon at all. */
  /** 0.8.351 (O-WEAPONS): `inTwoHands` = "wielding a (melee) weapon in two hands" — a two-handed weapon, or a versatile one
   *  held in the two-hand grip with the other hand empty (`weaponGrip.ts mainHeldInBothHands`); `versatileTwoHands` = "a
   *  one-handed versatile weapon in two hands" (Scrappy). `twoHanded` stays the weapon's own category ("a two-handed
   *  weapon"). */
  | { kind: 'self.wielding'; what: 'twoHanded' | 'shield' | 'offhand' | 'lightBlade' | 'heavyBlade' | 'bow' | 'crossbow' | 'sling' | 'shuriken' | 'handFree' | 'twoWeapons' | 'oneHanded' | 'unarmed' | 'inTwoHands' | 'versatileTwoHands' }
  /** S2a: the attack is made with a weapon whose name is one of these (a named-weapon feat: "with a bastard sword"). */
  | { kind: 'weaponName'; any: string[]; /** 0.8.331 (Two-Fisted Shooter: "…and have a loaded hand crossbow in your off hand"): the weapon in THIS hand is the one named, whatever the attack is made with. */ hand?: 'main' | 'offHand' }
  /** S2a: the attack uses an implement (an implement power, or a weapon power swung with an implement). */
  | { kind: 'implement' }
  /** pass69 (epic delve GAP-1): the implement in use is of a named TYPE — "any implement power you use through
   *  that type of implement" (Implement Expertise, and every feat scoped to a chosen implement type). The choice
   *  is the builder's; the grammar resolves it into this predicate rather than leaving a `manual` leaf that can
   *  never be satisfied. Matched against the implement's own groups first, then its printed name. */
  | { kind: 'implementType'; any: string[] }
  /** 0.8.353 (O-GEAR2): the implement in hand IS this item (its name or its enchantment's, a trailing "+N" ignored) — a
   *  superior implement's own property (Energized, Deadly, Accurate, Unerring …) follows the item, so a mid-fight swap
   *  away from it takes the bonus away (modifiers.ts). */
  | { kind: 'implementName'; any: string[] }
  /** S2a: the armor worn — categories (cloth, leather, hide, chainmail, scale, plate), the weights (light, heavy) or none. */
  | { kind: 'self.armor'; any: Array<'cloth' | 'leather' | 'hide' | 'chainmail' | 'scale' | 'plate' | 'light' | 'heavy' | 'none'> }
  /** S2a: at least `min` (default 1) creatures of that side are adjacent to the actor. 0.8.348 (D-LEADERS): `max` — at most
   *  that many ("while no allies are adjacent to you": `min 0, max 0`). */
  | { kind: 'self.adjacentTo'; who: 'ally' | 'enemy'; min?: number; max?: number;
      /** 0.8.351 (O-SIGHT-OA, Enmity's Eye: "if no OTHER enemy is adjacent to you"): the target is not counted. */
      exceptTarget?: boolean }
  /** S2a: at least one ally is within `squares` of the actor. Coverage batch 1: `bloodied` — a bloodied ally ("If no
   *  bloodied allies are within 5 squares of you at the start of your turn, the stance ends." — Rallying Lure). */
  | { kind: 'ally.within'; squares: number; bloodied?: boolean;
      /** 0.8.351 (O-REROLL-A — Bowstring of Accuracy: "while you have a drow or eladrin ally within 10 squares of you"): an
       *  ally carrying one of these powers (lowercase names) — a hero has no race on the board; its racial powers say it. */
      hasPower?: string[];
      /** 0.8.353 (O-REROLL-C): an ally of one of these races (lowercase) — the hero's `race` from the sheet, else a
       *  monster's creature type; an ally with neither falls back to `hasPower`. */
      race?: string[] }
  /** S2a: the target is within `squares` of the actor (`min` = at least that far). */
  | { kind: 'target.within'; squares: number; min?: boolean }
  /** Coverage batch 1: at least one creature other than the target stands within `squares` of the TARGET — any
   *  creature ("if any creatures are within 2 squares of it" — Echoing Threat), or one of the actor's enemies / allies
   *  ("if no enemies are adjacent to it" — Sparking Wounds). */
  | { kind: 'target.near'; side: 'creature' | 'enemy' | 'ally'; squares: number }
  /** Coverage batch 1 (Sword Duel): the target attacked the actor during its current or latest turn ("if the target does
   *  not attack you during its turn") — its `history.attackedThisTurn`. */
  | { kind: 'target.attackedMeThisTurn' }
  /** Coverage batch 1 (Persistent Spheres, Oath of Divine Lightning): the target moved at least `atLeast` squares of its
   *  own during its current or latest turn — walked, run, shifted, or moved by a power of its own; `walkOnly` leaves its
   *  shifts out ("Shifting doesn't count toward this movement"). Forced movement is not its own. */
  | { kind: 'target.movedThisTurn'; atLeast: number; walkOnly?: boolean }
  /** S2a: the target's size against the actor's (the bull-rush and Lost in the Crowd family). */
  | { kind: 'target.sizeRelative'; is: 'larger' | 'smaller' | 'sameOrSmaller' | 'sameOrLarger' | 'same' | 'atMostOneLarger' }
  | { kind: 'self.charged' }
  | { kind: 'self.firstAttackThisTurn' }
  /** Update 1 (SC1, predicate.selfState): the actor holds temporary hit points ("whenever you have temporary hit
   *  points" — Battlerager Vigor's damage bonus). */
  | { kind: 'self.hasTempHp' }
  /** 0.8.348 (D-TRAITS, the vampire's Vampiric Action: "if you have … more healing surges than your usual number of
   *  healing surges for the day"): the actor holds more healing surges than its surges per day (Blood Drinker's extra). */
  | { kind: 'self.extraSurges' }
  /** SC2 (schema 17): the holder of a granted bonus is adjacent to the creature that GRANTED it ("your allies gain a
   *  power bonus to damage rolls equal to your Constitution modifier while they are adjacent to you" — Battleborn
   *  Acuity). The grammar writes `self.adjacentToSource`; the engine resolves it to `self.adjacentToId` (the granting
   *  creature's id) the moment the modifier lands. */
  | { kind: 'self.adjacentToSource' }
  | { kind: 'self.adjacentToId'; id: CombatantId }
  | { kind: 'range'; is: 'adjacent' | 'nonadjacent' }
  | { kind: 'ally.adjacentTo'; who: 'target' }
  | { kind: 'flanking' }
  | { kind: 'opportunityAttack' }
  /** 0.8.358 (Track G, G-j — Devoted Challenge: "a melee basic attack GRANTED BY COMBAT CHALLENGE"): the attack is
   *  made because of one of these — a feature's own response ('combatChallenge': the attack its trigger answers
   *  with, `FrameOpts.viaFeature`) or 'opportunity' (an opportunity attack). */
  | { kind: 'attackVia'; any: string[] }
  | { kind: 'charging' }
  | { kind: 'defense'; which: DefenseKey[] }
  /** Session E (Appendix D #21): the power belongs to one of these classes (lowercase). */
  | { kind: 'power.class'; any: string[] }
  /** 0.8.351 (O-SIGHT-OA, Enmity's Eye): the power is one of these, by name (lower case; "evil eye of the vistani"). */
  | { kind: 'power.name'; any: string[] }
  /** Appendix D #18: the target has not yet started a turn this encounter (First Strike). */
  | { kind: 'target.hasNotActed' }
  /** 0.8.330 (Dancing Cobra): "If the target has made an opportunity attack against you during this turn" — the target
   *  took an opportunity attack against the actor in the turn now running (`history.oaAgainstThisTurn`). */
  | { kind: 'target.oaAgainstMeThisTurn' }
  /** Pack tactics: at least `min` allies of the attacker are adjacent to the target. */
  | { kind: 'alliesAdjacentToTarget'; min: number }
  /** S7 (summon.spiritCompanion): "while adjacent to your spirit companion" (the actor beside its own companion),
   *  "against enemies adjacent to your spirit companion" (the target beside the actor's companion); and whether the
   *  actor's companion of a kind is present at all ("Your spirit companion must be present" / "must not be present"). */
  | { kind: 'self.adjacentToCompanion' }
  | { kind: 'target.adjacentToCompanion' }
  | { kind: 'companionPresent'; present: boolean; which?: AreaOrigin }
  /** 0.8.290 (NNIxfsJAhYQLJFu0l0bo): "If you rolled an even number for the primary attack roll, make a
   *  secondary attack" (Chaos Bolt's Wild Magic line) — the natural d20 of the roll the rider hangs on, read by
   *  parity. `EvalContext.natural` carries it; absent (no roll yet) the predicate does not apply. */
  | { kind: 'rollParity'; parity: 'even' | 'odd' }
  /** 0.8.318 (owed round, Clever Teamwork's beast line — "If your beast companion is a target, …"): the target is a
   *  creature the actor owns as its companion (the ranger's beast, the sentinel's animal, a familiar). */
  | { kind: 'target.isCompanion' }
  /** 0.8.318 (owed round, Cosmic Vengeance — "If that hit was also a critical hit, …"): the hit that set off the
   *  trigger this rider answers was a critical hit (`EvalContext.triggeringCrit`). Outside such an answer it does not
   *  apply. */
  | { kind: 'triggeringCrit' }
  /** 0.8.330 (Furious Assault, Force of Balance): "1[W] extra damage if it's a weapon attack or 1d8 extra damage if it
   *  isn't" — the attack is a weapon attack. In a trigger's answer it is the TRIGGERING attack (the hit event carries
   *  `weaponAttack`: the attack names a weapon or the power the Weapon keyword; `EvalContext.triggeringWeaponAttack`);
   *  elsewhere the power in flight. With neither known it does not apply. */
  | { kind: 'weaponAttack' }
  /** The target is helpless (coup de grace lines). */
  | { kind: 'target.isHelpless' }
  /** Coverage batch 3: the target is a minion ("a NONMINION enemy" is its negation — Sublime Fury, Soul Shard Talisman). */
  | { kind: 'target.isMinion' }
  /** 0.8.348 (F-ALT): the target, or the creature itself, is flying — up in the air or moving by flight
   *  (engine/altitude.ts `isFlying`): "+2 attack against flying creatures" (Master of Wings), "While you are flying,
   *  you gain a +2 power bonus to Reflex" (Ride the Night Wind), a clumsy flier's −4. */
  | { kind: 'target.flying' }
  | { kind: 'self.flying' }
  /** 0.8.330 (Challenge-Seeking Weapon — "when you hit enemies that are at maximum hit points"): the target's hit points
   *  are its maximum; `self.atMaxHp` the actor's ("while you're at maximum hit points"). */
  | { kind: 'target.atMaxHp' }
  | { kind: 'self.atMaxHp' }
  /** 0.8.348 (D-GRAMMAR item 9 — Stubborn Survivor "whenever you have no action points remaining", Psionic Fortune "While
   *  you have at least 1 power point"): the actor's action points (`ActionBudget.actionPoints`) or psionic power points
   *  (`usage.pools.pp`) are within [min, max]. */
  | { kind: 'self.resource'; what: 'actionPoints' | 'powerPoints' | /** 0.8.351 (O-LEADERS, Phial of the Empty Vessel) */ 'healingSurges' | /** 0.8.351 (O-GRAMMAR-B item 6 — Ring of Dimensional Escape: "If you've reached at least one milestone today") */ 'milestones'; min?: number; max?: number }
  /** 0.8.348 (D-GRAMMAR item 9 — Eager Advance "on your first turn during an encounter"): the actor's first turn of the fight. */
  | { kind: 'self.firstTurn' }
  /** 0.8.353 (O-REROLL-C — the Level 5 Stormraider Feature: "If your initiative is higher than any enemy's initiative"): the
   *  creature's initiative this encounter is above every standing enemy's. */
  | { kind: 'self.initiativeAboveEnemies' }
  /** 0.8.353 (O-REROLL-C — Bowstring of Accuracy): the creature has one of these powers (lowercase names) unexpended — the
   *  price an answer pays (`Effect expendPower`). */
  | { kind: 'self.powerReady'; any: string[] }
  /** 0.8.348 (D-GRAMMAR item 9 — Mark of Storm "when flying"): the actor is aloft (altitude above 0). */
  | { kind: 'self.flying' }
  /** 0.8.351 (O-GRAMMAR-B item 2 — Fast Runner "when you charge or run", Psionic Celerity "Whenever you run or charge"): the
   *  owner's own move is one of these — judged where its speed is counted (engine/movement.ts `speedFor`, the charge and
   *  the run). Nowhere else does it hold. */
  | { kind: 'moveMode'; modes: Array<'charge' | 'run'> }
  /** 0.8.351 (O-GRAMMAR-B item 2 — Liberating Teleport "If you teleport on your turn, you gain a +2 feat bonus to saving
   *  throws at the end of that turn"): the actor teleported during its own turn (`CombatantHistory.teleportedThisTurn`). */
  | { kind: 'self.teleportedThisTurn' }
  /** Update 1 (S5, attack.multiHit): how the swings of THIS use went so far — "If both attacks hit" (`both`), "If
   *  one attack hits" / "If at least one attack roll hits" (`atLeastOne`), "If the first attack roll hits"
   *  (`first`), "If the second attack roll hits" (`second`), "If two attacks hit" (2), "If all three attacks hit"
   *  (`all`), "If both attacks miss" (`none`). Evaluated against `EvalContext.hits` (the frame's tally for the
   *  target the rider is about); with no attack in flight it does not apply. */
  | { kind: 'attackHits'; count: 'both' | 'all' | 'atLeastOne' | 'none' | 'first' | 'second' | number }
  /** 0.8.309 (Vault the Fallen): HOW MANY creatures this use of the power targeted — "If you target two
   *  creatures, you can shift 1 square after the first attack". A card whose Target line offers a range ("One or
   *  two creatures") prints riders that only apply at the top of it. Read off `EvalContext.targetCount`, which the
   *  effect environment fills from the use's own target list (`EffectEnv.attackTargetIds`); with no list known the
   *  gate does not apply, so nothing is granted on a guess. */
  | { kind: 'self.targetCount'; min: number; max?: number }
  /** Update 1 (S5, attack.multiHit): an ability-score gate — "have Dexterity 15 or higher" (Rain of Blows). */
  | { kind: 'self.ability'; ability: AbilityKey; min: number }
  /** Update 1 (S6, stance.entry): the actor is in a stance — any, one of a shape ("if you are raging", "while you
   *  are in beast form" → `form`), or one by name ("while in the X stance" → `label`, lowercase). */
  | { kind: 'self.stance'; form?: 'stance' | 'rage' | 'aspect' | 'form'; label?: string }
  /** S6 (condition.custom): the target / the actor carries the labelled effect ("while the target is affected by
   *  your thought harvest", "while affected by shade venom") — a `custom` condition whose `data.label` matches. */
  | { kind: 'target.affectedBy'; label: string }
  /** 0.8.353 (O-GRAMMAR-E item 6 — Corralling Song: "If the target is not adjacent to an enemy"): a creature hostile to the target
   *  (the user's side, the user included) stands adjacent to it. */
  | { kind: 'target.adjacentToFoe' }
  | { kind: 'self.affectedBy'; label: string }
  /** 0.8.306: a named POWER of the actor's is currently active — the printed Requirement "The power Form of
   *  the Primeval Bear must be active in order to use this power" (and "while X is active" / "if X is
   *  active"). True when the actor carries a stance that card entered (`Effect.stance.sourcePower`, or the
   *  stance's own label when the card names the form) or an ongoing effect labelled with it. When the named
   *  power is one the actor does not have, or one whose compiled body enters nothing the engine can see (a
   *  passive feature), the leaf answers `manual` and blocks nothing — the reading before this leaf existed. */
  | { kind: 'self.powerActive'; power: string }
  /** 0.8.365 (Z2 — `ZoneEffects.grants`): the zone `zoneId` stands and, as each part names, the target stands in it (of the
   *  side `targetOf` names, relative to the zone's owner), the carrier stands in it, or the owner's spirit companion does. The
   *  grammar writes `zoneId: ''`; the engine stamps the zone's id when the grant lands. */
  | { kind: 'zone'; zoneId: string; targetIn?: boolean; targetOf?: ZoneFilter; selfIn?: boolean; companionIn?: boolean };

export interface Modifier {
  /** Named resolved effect identity; raw additive feature contribution rows omit it. */
  stackingKey?: string;
  id?: string;
  source: string;
  applies: ModifierApplies;
  type: ModifierType;
  value: number;
  predicate: Predicate;
  /** Player override for manual predicates: auto (engine decides), on, off. */
  override?: 'auto' | 'on' | 'off';
  /** skill: which skill; defense: which defenses. */
  skill?: string;
  /** 0.8.353 (O-ITEMS2): skillInstead — the skill the check may be made with instead of `skill`. */
  insteadSkill?: string;
  defenses?: DefenseKey[];
  /** damage: extra dice rolled when the predicate holds ("1d6 extra damage against an enemy it is flanking"). */
  dice?: string;
  /** 0.8.317 (E1, Shocking Flame): damage: the TYPE of this extra damage ("an extra 2 fire damage"). The engine
   *  folds it into the hit as its own typed quantity, so a fire resistance reaches it and not the rest. */
  damageType?: string[];
  /** pass69 synergy GAP-11: the bonus is `value` PER creature the count names, evaluated at roll time —
   *  "Strength + 1 PER ENEMY ADJACENT TO YOU vs. AC" (Valiant Strike, and every attack line of that shape).
   *  A situational count has no flat form, so before this the clause was dropped from the compiled power and
   *  from `notAutomated` alike: the build's headline synergy was silently worth nothing.
   *  0.8.330 (Twisted Eye): `sourceAllies` — per ally OF THE CREATURE THAT APPLIED IT (`perOf`, stamped when the timed
   *  modifier lands) standing within `perRange` squares (default 1: adjacent) of the roller, the applier itself not
   *  counted: "the target takes a penalty to attack rolls equal to the number of YOUR allies adjacent to it". With no
   *  `perOf` the count is 0 and nothing applies. */
  per?: 'adjacentEnemies' | 'adjacentAllies' | 'sourceAllies' | 'alliesWithFeature';
  perOf?: CombatantId;
  perRange?: number;
  /** 0.8.353 (O-GRAMMAR-E item 5 — Seasoned Veteran: "This bonus increases by 1 for each ally within 5 squares of you who also has
   *  this feat (maximum +5)"): `alliesWithFeature` — one per ally within `perRange` carrying the feature flag `perFeature`, the
   *  count capped at `perMax` (the feat's own +1 is its first modifier, or the builder's stamp on a seat). */
  perFeature?: string;
  perMax?: number;
  /** S3: the bonus counts only against attacks or effects this filter matches ("+2 to saving throws against fear
   *  effects", "+1 power bonus to AC and Reflex against melee attacks"). Absent = every attack. */
  against?: AttackFilter;
  /** SC2 (schema 17): an attacker-side bonus that counts only against ONE creature ("+2 power bonus to your next attack
   *  roll against the enemy that damaged the target" — Shield of Devotion): the condition's `vsId`, stamped on the
   *  modifier when the condition's modifiers are gathered, and matched against the attack's target. */
  vsId?: CombatantId;
  /** 0.8.331: `forcedDistance` — which forced moves it lengthens (absent = push, pull and slide). */
  forcedMoves?: ForcedMoveKind[];
  /** 0.8.344: `critDamage` — "per enhancement bonus of the weapon you wield": `value` × the wielded weapon's +N. */
  perEnhancement?: boolean;
  /** 0.8.351 (O-REROLL-A): `reroll` — the rerolling card(s) the bonus rides ("when you use your elven accuracy power"). */
  /** 0.8.353 (O-REROLL-C — Boon of Kukulkan: "Whenever you reroll an attack roll, a skill check, or an ability check"): an
   *  `applies 'reroll'` bonus that counts on a failed skill check's reroll too (`checkReroll.ts`). */
  rerollChecks?: boolean;
  rerollBy?: string[];
  /** 0.8.351 (O-REROLL-A): `reroll` — the attack power(s) whose roll it must be ("Nimble Strike: … you can add a +2 bonus
   *  to the reroll"). */
  rerolledPower?: string[];
}

// ── Powers and effects (§3.2) ─────────────────────────────────────────────

export type PowerUsage =
  /** Update 1 (S4, resource.powerPoints): `pool` names the point pool an AUGMENT of this power spends from
   *  ('pp' — psionic power points, `Combatant.usage.pools`). The power itself never expends. */
  | { kind: 'atWill'; pool?: string }
  /** `pool`: several powers share one use counter (Healing Infusion); `uses` is the pool size. */
  | { kind: 'encounter'; uses?: number; pool?: string }
  /** `reliable`: not expended when every attack roll misses (Brute Strike).
   *  Update 1 (S4, resource.usage): `uses` = "you can use this power twice per day" (Call Celestial Steed);
   *  `usesAbility` = "a number of times per day equal to your Wisdom modifier (minimum 1)" (Lay on Hands). */
  | { kind: 'daily'; reliable?: boolean; uses?: number; usesAbility?: AbilityKey; pool?: string }
  | { kind: 'recharge'; value: number }
  | { kind: 'rechargeWhenBloodied' }
  | { kind: 'aura' }
  | { kind: 'trait' }
  | { kind: 'itemDaily' }
  /** Update 1 (S4, item.consumableUsage): `charges` = how many uses the consumable holds (default 1);
   *  `consume` = how a charge is spent, so the bar's consumable control says the right word. */
  | { kind: 'consumable'; charges?: number; consume?: 'drink' | 'apply' | 'throw' | 'use' }
  /** Update 1 (S4, resource.usage): the compendium's "Removed" usage — a card errata retired (the two
   *  Artificer infusions). The bar hides it and the audit accounts it; it is NEVER treated as at-will. */
  | { kind: 'removed'; reason?: string };

/**
 * Update 1 (S4, resource.usage): when a power's use is refunded instead of spent.
 * `allMiss` = every attack roll missed (the Reliable keyword, and "if you miss all targets"); `miss` = the
 * single attack missed; `hit` = the attack hit; `kill` = the attack dropped a target to 0 hit points;
 * `always` = the text refunds it unconditionally ("The power is not expended.").
 * 0.8.318 (round 3): `secondaryMiss` = the SECONDARY attack was made and missed ("You do not expend this power." on
 * Two-Beast Strike's secondary Miss line).
 */
/** 0.8.351 (O-ITEMS — Brand of Death's Gate: "The first time you use this power each day, you regain the use of the power
 *  if it reduces the target to 0 hit points"): `killOncePerDay` = the `kill` refund, given once until the extended rest
 *  (engine/itemRules1105 `dailyRefundTaken`). */
export type NotExpendedWhen = 'allMiss' | 'miss' | 'hit' | 'kill' | 'always' | 'secondaryMiss' | 'killOncePerDay';

/**
 * Update 1 (S4, resource.usage): a usage sentence read off a power's Special or Effect line by
 * `parseUsageRule` (effectText.ts) — "You can use this power twice per encounter, but only once per
 * round." (Healing Word), "three times per encounter" (Majestic Word at 16th), "twice per day" (Call
 * Celestial Steed), "a number of times per day equal to your Wisdom modifier (minimum 1)" (Lay on Hands).
 * Stage 2 folds it into `PowerUsage` / `PowerDef`; a sentence the rule cannot read returns null (fail loud).
 */
export interface UsageRule {
  /** How many uses in the window ("twice per encounter" = 2). */
  uses?: number;
  /** Which window the uses refill in. */
  per?: 'encounter' | 'day';
  /** The count is an ability modifier instead of a printed number ("equal to your Wisdom modifier"). */
  usesAbility?: AbilityKey;
  /** "…but only once per round." */
  oncePerRound?: boolean;
  /** "…but only once per turn." */
  oncePerTurn?: boolean;
  /** 0.8.330 (Healing Infusion): the sentence counts CARDS, not uses — "You can use two Healing Infusion powers per
   *  encounter" — so every card printing it draws on one shared budget, keyed by the counted name in lower case
   *  ('healing infusion'; `PowerUsage.encounter.pool`). */
  pool?: string;
}

/** Update 1 (S7, summon.*): the creature an attack is made FROM when it is not the actor — "Melee spirit 1" /
 *  "Close burst spirit 2" (the shaman's spirit companion, a conjuration), "Melee beast 1" / "Melee weapon (beast 1)"
 *  (the ranger's beast companion, an owned creature), "Area burst 1 within 20 centered on your familiar's square"
 *  (the familiar), and `conjuration` — the conjuration THIS power made ("One creature adjacent to the flaming
 *  sphere"). Reach, range, sight and flanking are measured from that creature's square; a use with no such
 *  creature present is refused ("your spirit companion must be present"). */
/** pass69 residual 2: `primaryTarget` — a secondary stage's burst centred on the creature the PRIMARY attack
 *  hit ("Area burst 1 centered on the primary target" — Acid Arrow). The square is known at resolution time, so
 *  the engine places the burst there instead of asking for an origin or defaulting to the caster's own. */
/** 0.8.351 (O-GRAMMAR-C item 6, Furious Immolation: "Make a secondary attack as an area burst 4 with the same origin square"):
 *  `sameOrigin` — a secondary stage placed on the primary attack's own origin square, made once for the use. */
export type AreaOrigin = 'spirit' | 'beast' | 'familiar' | 'conjuration' | 'primaryTarget' | 'sameOrigin';

export type AreaSpec =
  | { kind: 'melee'; reach: number; weapon?: boolean; origin?: AreaOrigin }
  | { kind: 'ranged'; range: number; long?: number; weapon?: boolean; origin?: AreaOrigin }
  | { kind: 'closeBurst'; size: number; origin?: AreaOrigin }
  | { kind: 'closeBlast'; size: number; origin?: AreaOrigin }
  | { kind: 'areaBurst'; size: number; within: number; origin?: AreaOrigin }
  | { kind: 'wall'; length: number; within: number }
  | { kind: 'personal' };

export interface TargetSpec {
  /** Only nearest visible eligible targets; ties remain legal. Source opt-in, never inferred from designation effects. */
  nearestVisible?: boolean;
  /** 0.8.330 (Armor of Dark Majesty — "Place your Warlock's Curse on any enemy you can see, rather than the nearest
   *  enemy"): only targets the user can SEE (the visibility half of `nearestVisible`, without the nearest). */
  visible?: boolean;
  /** An additional target restriction, evaluated by the shared predicate authority. */
  predicate?: Predicate;
  count: 'one' | 'two' | 'three' | 'each' | number;
  filter: 'creature' | 'enemy' | 'ally' | 'self' | 'object' | 'allyOrSelf';
  /** pass69 (object targets): the printed target line admits objects beside creatures —
   *  "one creature or object", "each creature or object in the burst" (RC "Attacking
   *  Objects": a power reaches an object only when it says so, or when it is a basic
   *  attack). `filter: 'object'` is the objects-only line; this is the "or object" one. */
  includesObjects?: boolean;
  /** "one creature; it can make this attack twice against that creature"
   *  — the number of attacks rolled per chosen target. */
  attacksPerTarget?: number;
  /** Update 1 (S5, attack.multiHit): attacks added when a predicate holds at the declare — "If you're wielding a
   *  flail, a light blade, or a spear and have Dexterity 15 or higher, make the attack a third time" (Rain of
   *  Blows). Each entry whose predicate holds adds `count` swings against the chosen target. */
  extraAttacks?: Array<{ count: number; predicate: Predicate }>;
  /** Update 1 (S5, attack.secondaryProse): "One creature other than the primary target" — a secondary stage that
   *  must pick someone else (the engine's nearest other candidate; a seat's second target). */
  exclude?: 'primaryTarget';
  /** 0.8.317 (E1 fix round, Twin-Soul Strike): "The primary target or another creature" — the stage may swing at the
   *  primary target again OR at another creature it can reach; the seat chooses, and the engine's own pick is the
   *  primary target while it is still a legal target. */
  primaryOrOther?: boolean;
  /** 0.8.353 (T-TARGET, Split the Tree — "Two creatures within 3 squares of each other"): the picks must stand within
   *  `within` squares of each other ("adjacent to each other" = 1). `chain`: each pick within `within` of at least one
   *  other pick ("adjacent to at least one other target"). Checked on the whole pick (`mutualPickProblem`). */
  mutual?: { within: number; chain?: boolean };
  /** 0.8.353 (T-TARGET): the target line could not be read for this card's shape — a melee or ranged card whose line read
   *  as "each creature" without saying where (it would reach every creature in range and sight, allies included). The
   *  engine refuses the use with this sentence rather than swinging at everyone; the card stays on the by-hand list. */
  unread?: string;
  /** Raw text kept for display + coverage audit. */
  text?: string;
}

export interface DamageSpec {
  /** Dice expression ("2d8+3"); monsters carry it verbatim. */
  dice?: string;
  /** [W] multiplier (PC weapon powers). The engine substitutes the wielded
   *  weapon's damage die from Combatant.weapon. */
  weaponDice?: number;
  /** 0.8.308 (Whirling Step / Whirling Lunge): WHICH HAND the compendium's parenthetical names
   *  for this expression — "1[W] damage (OFF-HAND WEAPON)" (25 cards: the barbarian's Whirling line, Frenzied
   *  Scramble, Whirling Skirmish, Whirling Rend, the ranger's Ruffling Sting, Two-Wolf Pounce, the fighter's
   *  Blinding Cut…), "2[W] (MAIN WEAPON)" (Eruption of Steel). The annotation used to be stripped as a display
   *  qualifier, so every off-hand rider rolled the MAIN weapon's die and enhancement. `damageAmount` substitutes
   *  `Combatant.offHand` for `'offHand'` (falling back to the main hand when nothing is held there, which is
   *  what a card whose Requirement the seat has stopped meeting deserves rather than no damage at all). */
  hand?: 'main' | 'offHand';
  /** 0.8.309 (the residual of the line above): a hand mark can sit INSIDE an expression, on one term of several
   *  — "2[W] + 1[W] (off-hand weapon) + Strength modifier damage" (Blood-Spattered Frenzy, Whirling Frenzy,
   *  Binding Cahulaks' "(off-hand end)"), "2[W] (main weapon) + 2[W] (off-hand weapon) + …" (Eruption of
   *  Steel). `weaponDice` is still the whole expression's multiplier (their SUM, for every reader that knows
   *  only it — the sheet's card, the coverage audit, half-damage); `weaponTerms` is what the engine ROLLS, each
   *  term against the weapon its own mark names and an unmarked term against the main hand. */
  weaponTerms?: Array<{ count: number; hand?: 'main' | 'offHand' }>;
  /** 0.8.323 (ql0wzQuqhevkvbTuZEGh): the literal head of `dice` ("2d6" of "2d6+4") IS this attack's weapon
   *  dice — the card printed [W] and the seat took the sheet's resolved number for the weapon in hand. The wielded
   *  weapon's brutal reroll reaches that head (RC p.269: a brutal weapon rerolls its own damage dice); nothing else
   *  changes — the enhancement and the ability are already inside the flat, so the head adds neither. A brutal
   *  mordenkrad had kept its 1s on every sheet-resolved card, because the whole expression rolled as rider dice. */
  weaponHead?: boolean;
  /** 0.8.317 (E1): "2[B]" — the BEAST companion's damage die, times this (the die of the creature rolling: its seated
   *  basic attack's dice). Only a stage the beast makes carries it. */
  beastDice?: number;
  /** 0.8.317 (E1): a second ability modifier ADDED to `ability` — "beast's Strength modifier + beast's Dexterity
   *  modifier" (Twin-Soul Strike), both the roller's own. */
  plusAbility?: AbilityKey;
  ability?: AbilityKey;
  flat?: number;
  type: string[];
  /** "Half damage" miss line; never on minions. */
  halfOnMiss?: boolean;
  /** 0.8.351 (O-WEAPONS — Living Death Strike: "Effect: You can lose a healing surge to deal an additional 2[W] necrotic
   *  damage"): an extra packet printed in the EFFECT line, so it is dealt hit or miss — on a miss it is rolled into the
   *  packet the Miss line's "Half damage" halves (attack.ts). Only read on a `hit` damage effect with `extra`. */
  alsoOnMiss?: boolean;
  /** Extra crit dice from the item ("+Nd6 on crit"). */
  critDice?: string;
  /** Automatic (no attack roll) damage, e.g. Miss: 5 acid damage. */
  auto?: boolean;
  /** 0.8.297 (Flurry of Blows): added when the creature was NOT a target of the triggering attack ("the damage
   *  increases by 2 (4 at 11th level and 6 at 21st level)"); read against `EffectEnv.attackTargetIds`. */
  notAttackTargetBonus?: number;
  /** Appendix D #6: conditional damage swaps ("2d12+3 while bloodied", "2d8 if the target
   *  grants combat advantage"). The first alternate whose predicate holds replaces the
   *  dice/weaponDice/flat/ability of the base spec (fields left out keep the base value). */
  alternates?: Array<{ predicate: Predicate; dice?: string; weaponDice?: number; flat?: number; ability?: AbilityKey; type?: string[] }>;
  /** Update 1 (S3, damage.extraDice): this expression is EXTRA damage on the attack it rides ("2d6 extra fire and
   *  radiant damage", "1[W] extra damage"). The engine folds it into that attack's damage roll — one intake, and
   *  maximized with the rest on a critical hit — instead of applying a packet of its own; with no attack to ride
   *  (a trait's aura, a zone) it is applied as its own packet. */
  extra?: boolean;
  /** Update 1 (S3, damage.halfAbility): `ability`'s modifier is multiplied by this before it is added — 0.5 for
   *  "one-half your Strength modifier" (rounded DOWN, RC), 2 for "twice your Constitution modifier". Default 1. */
  abilityFactor?: number;
  /** Update 1 (S3, damage.eitherAbility): "Charisma or Constitution modifier" — the engine adds the HIGHEST of
   *  these modifiers. `ability` always carries the first of them, so a reader that knows only `ability` still
   *  scores a sane number. */
  abilityAny?: AbilityKey[];
  /** Update 1 (S3, damage.perTargetScaling): the whole expression is added once per counted thing ("1 damage for
   *  each enemy adjacent to you", "1[W] extra damage for each ally within 2 squares of you (maximum 4[W])").
   *  `within` is the radius for the `…Within` counts; `max` caps how many times it counts. */
  per?: { of: 'enemyAdjacentToSelf' | 'allyAdjacentToSelf' | 'enemyAdjacentToTarget' | 'allyAdjacentToTarget' | 'allyWithin' | 'enemyWithin' | 'targetHit' | 'squaresMoved'; within?: number; max?: number };
  /** Update 1 (S3, damage.unreducible): resistance and immunity do not apply to this damage ("this damage ignores
   *  all resistances"). */
  ignoreResist?: boolean;
  /** Update 1 (S3, damage.unreducible): the `insubstantial` halving does not apply ("this damage ignores
   *  insubstantial"). */
  ignoreInsubstantial?: boolean;
  /** Update 1 (S3, damage.unreducible): "which can't be reduced in any way" — no resistance, no immunity, no
   *  insubstantial halving and no `reduceDamage` interrupt touches it. Temporary hit points still absorb it. */
  unreducible?: boolean;
  /** 0.8.331 (Sneak in the Attack: "extra damage … equal to your Sneak Attack damage"): the damage is the dice of the
   *  power user's own feature trigger with this key ('sneakAttack'), as that trigger would roll them (tier, rewrites).
   *  It is not a use of that feature. */
  featureDice?: string;
  /** 0.8.351 (O-LEADERS, Breaching Action / Elemental Breach): the damage type is the one the dealer chose for this feature
   *  (`Combatant.featureChoices[key]`); untyped when nothing was chosen. */
  typeFromChoice?: string;
}

export type ForcedMoveKind = 'push' | 'pull' | 'slide';

export type EffectWho = 'target' | 'self' | 'ally' | 'triggering' | 'eachAdjacentEnemy' | 'eachAdjacentAlly' | 'eachAdjacentCreature' | 'targetAlliesAdjacent' | 'eachEnemyInArea' | 'eachAllyInArea'
  /** Session E: one enemy adjacent to the actor other than the target (Cleave) — the engine picks in delves,
   *  a seat gets a `chooseTarget` decision at the table; the ally the trigger is about (bard virtues). */
  | 'oneAdjacentEnemy' | 'triggeringAlly'
  /** 0.8.357 (found on Track G, G-g — Word of Life: "the ATTACKING ENEMY takes a -5 penalty to all defenses" on a card
   *  whose target is the ally it heals): the ENEMY the answered event came from — the attacker of an ally's hit, the
   *  cause of an ally's drop, the enemy that hit the owner — whoever the card's own target is. Nobody when the event
   *  has no enemy in it (`EffectEnv.triggeringEnemyId`). */
  | 'triggeringEnemy'
  /** SB1 (QdAVz90w87a5JE73piJm): "one creature grabbed by it", "the creature you are grabbing", "the grabbed
   *  creature" — every creature the actor holds (`status.grabbing`), never the attack's target. */
  | 'grabbed'
  /** Update 1 (S2b), the who grammar: "each enemy adjacent to the target", "each creature adjacent to the target". */
  | 'eachEnemyAdjacentToTarget' | 'eachCreatureAdjacentToTarget'
  /** Lane E1 (Slashing Wake: "when you leave a square by teleporting, enemies adjacent to that square take damage …"): the
   *  actor's enemies adjacent to the square the answered move LEFT (`EffectEnv.triggeringFromPos`); nobody without one. */
  | 'eachEnemyAdjacentToVacated'
  /** Update 1 (S5, attack.secondaryProse): inside a secondary stage "the primary target" is the creature the
   *  primary attack hit (`EffectEnv.primaryTargetId`); "the secondary target" in that stage is `target`. */
  | 'primaryTarget'
  /** Update 1 (S5, attack.targetingRule): "one creature adjacent to you" (a pick, any side) and "each creature in
   *  the burst" (everyone in the area but the actor). */
  | 'oneAdjacentCreature' | 'eachCreatureInArea'
  /** 0.8.308 (Whirling Step): "one or two enemies that are adjacent to you AT SOME POINT DURING
   *  THE SHIFT" — the set is not the neighbours of the square the mover ENDS in, it is every enemy that stood
   *  beside ANY square of the path it walked, the one it started in included. Read off
   *  `Combatant.history.lastMovePath`, which every landed move/shift records; with no path recorded (a state
   *  written before this existed, or an effect that never moved) it degrades to the mover's current neighbours,
   *  which is the old behaviour and never a larger set than the card allows. */
  | 'oneEnemyAdjacentDuringMove' | 'eachEnemyAdjacentDuringMove'
  /** 0.8.351 (O-GRAMMAR-C item 4, Seed of Chaos — "You or an ally you can see spends an action point …. The triggering character
   *  gains …"): the creature the event was about on a "you or an ally" head — the ally when it was an ally's, else the owner. */
  | 'youOrTriggeringAlly'
  /** Update 1 (S7, summon.spiritCompanion): the actor's COMPANION — "your spirit companion" (the spirit conjuration
   *  when the effect moves it: "You can teleport your spirit companion to a space adjacent to the target"), "your
   *  beast companion" / "your familiar" / "the beast" (the owned creature); `owner` is the creature an owned
   *  creature belongs to (a summon's Intrinsic Nature: "you are dazed" is about the summoner); the subjects around
   *  the companion — "each ally adjacent to your spirit companion", "one ally adjacent to your spirit companion",
   *  "each enemy adjacent to your spirit companion", "each creature adjacent to your spirit companion"; and the
   *  within-N spellings with `OfCompanion` ("one ally within 5 squares of your spirit companion"). */
  | 'companion' | 'owner' | 'eachAllyAdjacentToCompanion' | 'oneAllyAdjacentToCompanion' | 'eachEnemyAdjacentToCompanion' | 'oneEnemyAdjacentToCompanion' | 'eachCreatureAdjacentToCompanion'
  /** S2b: a subject at a distance — "each enemy within 5 squares of you", "one ally within 10 squares of you",
   *  "you or an ally within 5 squares of you", "each creature within 3 squares of the target". Spelled as a string
   *  (`eachEnemyWithin5`, `oneAllyOrSelfWithin5`, `eachCreatureWithin3OfTarget`) so every consumer that reads
   *  `who` as a word keeps working; `parseWhoWithin` (engine/effects.ts) reads it back. */
  /** 0.8.309 (Battle Chant): the power's OWN target list — every creature this use targeted. "Each target gains a
   *  +2 power bonus …" normally compiles to `target` and is applied once per target; inside a chooser that has
   *  taken over "the target" for its pick, the words still mean the card's targets, so the chooser rebinds them to
   *  this. Read off `EffectEnv.powerTargetIds`; with no list known it degrades to the one bound target. */
  | 'eachTarget'
  /** 0.8.311 (Draconic Challenge): the enemies among the triggering use's targets (`powerTargetIds`, else the
   *  trigger payload's `attackTargetIds`) — "each enemy targeted by that power". */
  | 'eachTargetEnemy'
  /** Coverage batch 1 (Rumbling Doom): "each enemy marked by you", "each enemy marked by you that is not adjacent to you"
   *  — the actor's own marks, wherever the marked creatures stand. */
  | 'eachEnemyMarkedBySelf' | 'eachEnemyMarkedBySelfNotAdjacent'
  /** 0.8.309: a ONE-creature pick from the power's own area — "Choose an enemy in the burst." A seat picks
   *  through a `chooseTarget` window, the engine takes the best candidate otherwise, exactly as the other
   *  one-creature picks do. */
  | 'oneEnemyInArea' | 'oneAllyInArea' | 'oneCreatureInArea'
  /** 0.8.325 (Rain of Hammers Ki Focus): a ONE-creature pick among the enemies the actor has hit with an attack during
   *  this turn (`CombatantHistory.hitThisTurn`) — "an enemy that you already hit with an attack during this turn". */
  | 'oneEnemyHitThisTurn'
  /** 0.8.330 (Paint the Bulls-Eye): "your allies" with no place named — every ally of the actor, wherever it stands
   *  (never the actor itself). */
  | 'eachAlly'
  /** 0.8.331 (Hidden Strike: "the passive Insight of creatures observing you"): every enemy of the actor that can see it
   *  (line of sight, not blinded) — the creatures a deception has to fool. */
  | 'eachEnemyObserving'
  /** 0.8.353 (O-CONJ-D — Call Forth the Seven Keys' seventh benefit): "You and each ally who can see you or the keybearer" —
   *  the actor and every ally of it that can see it or the expended conjuration's square (`EffectEnv.anchorCell`). */
  | 'selfAndEachAllySeeingSelfOrConjuration'
  | WhoWithin;

/** Coverage batch 1: `Bloodied` — only bloodied creatures of that side ("each bloodied ally within 5 squares of you" —
 *  Rallying Lure). */
export type WhoWithin = `${'each' | 'one'}${'' | 'Bloodied'}${'Ally' | 'Enemy' | 'Creature' | 'AllyOrSelf'}Within${number}${'' | 'OfTarget' | 'OfCompanion' | 'OfSelfOrTarget' | 'OfConjuration'}`;

/** Where an engine-chosen shift/teleport/move lands (Appendix D #16). Update 1 (S5, move.destinationChoice):
 *  `adjacentToAlly` ("to a square adjacent to an ally"), `adjacentToTriggering` ("adjacent to the triggering
 *  enemy"), `notAdjacentToEnemies` ("must not end the shift adjacent to any enemy"), and a radius around the
 *  mover or the target ("to a square within 3 squares of it" → `within3OfTarget`). A seat's `moveDestination`
 *  decision offers every legal cell the destination allows; the engine's heuristic picks among them otherwise. */
export type MoveDestination = 'adjacentToTarget' | 'adjacentToSelf' | 'vacatedByTarget' | 'awayFromEnemies' | 'towardTarget'
  | 'adjacentToAlly' | 'adjacentToTriggering' | 'notAdjacentToEnemies' | `within${number}Of${'Self' | 'Target'}`
  /** S7 (summon.spiritCompanion): "to a space adjacent to your spirit companion", "toward your spirit companion". */
  | 'adjacentToCompanion' | 'towardCompanion'
  /** 0.8.296 (Swarm of Shadows): "You teleport to a square in the blast" — a square of the power's own area
   *  (`EffectEnv.areaCells`); the sentence had been dropped without a note. */
  | 'inArea'
  /** 0.8.330 (Dimensional Scramble, real-play telemetry 4+2): "you teleport the target to a square ADJACENT TO THE BURST"
   *  — a square outside the power's own area beside one of its squares (`adjacentToArea`); augment 2's "to ANOTHER
   *  square IN OR ADJACENT TO the burst" — a square of the area or beside it, never the one the mover stands in
   *  (`anotherInOrAdjacentToArea`; `inOrAdjacentToArea` when the card does not say "another"). Self-moves and
   *  teleports only: a forced move to such a square stays a note (its greedy path does not aim at an area). */
  | 'adjacentToArea' | 'inOrAdjacentToArea' | 'anotherInOrAdjacentToArea'
  /** 0.8.309 (the 0.8.308 residual, Luring Strike): the square the ACTOR itself just left — "you shift 1 square
   *  and slide the target 1 square INTO THE SPACE YOU OCCUPIED" (also "the space you left", "the square you
   *  vacated"). `vacatedByTarget` is its mirror, the square the TARGET left. Resolved from the actor's own
   *  `history.lastMovePath[0]`, and only while that record still ends where the actor stands — a path left over
   *  from an earlier move names no square and the move says so. */
  | 'vacated'
  /** 0.8.317 (E1, Compelling Blade's " Censure of Retribution": "…, but after the slide, you must be adjacent to the
   *  target"): a square ADJACENT TO WHERE THE MOVER STARTS. The target is slid into the square the shifter left,
   *  so ending beside that square is what the sentence asks of the shift. */
  | 'adjacentToStart'
  /** 0.8.348 (D-GRAMMAR item 12 — Betrayal: "slide the target 1 square to a square adjacent to an enemy"; Bat Aside: "to a
   *  square adjacent to one or more of its allies", said of an enemy target): beside an ENEMY of the power's user other than
   *  the mover — the seat's pick, else the one nearest the mover. */
  | 'adjacentToEnemy'
  /** 0.8.351 (O-GRAMMAR-B item 4): beside the creature or conjuration the card NAMES (`anchorName` on the move) — "to a
   *  square adjacent to the anomaly" (Psychic Anomaly Attack), "adjacent to the wicker man", "adjacent to the balor" (the
   *  summoned balor's own slide), "adjacent to the zephyr" (engine/oGrammarBEngine.ts `namedAnchor`). */
  | 'adjacentToNamed'
  /** 0.8.351 (O-GRAMMAR-B item 4): square SETS — "adjacent to any creature" (Inexplicable Attraction), "to a square outside
   *  the burst" (Stone Root Spirit), "to a square within the zone created by guarded land" (Land's Rebuke; `anchorName` is
   *  the zone's name). Forced moves pick among the squares in reach that qualify (`squareSetOk`). */
  | 'adjacentToCreature' | 'outsideArea' | 'inNamedZone'
  /** 0.8.353 (O-GRAMMAR-E item 6 — Corralling Song: "slide the target 3 squares to a space that must be adjacent to an enemy"): a
   *  square beside a creature hostile to the MOVER (the user's side, for an enemy slid). */
  | 'adjacentToFoeOfMover';

/** Update 1 (S5, move.speedAndModes): how far a shift, teleport or move reaches — a count, the mover's speed,
 *  half its speed ("shift up to half your speed"), or no printed range at all ("You teleport the target to a
 *  square adjacent to you" — `any`: as far as the destination needs, within the power's own range). */
export type MoveSquares = number | 'speed' | 'halfSpeed' | 'any';

/** 0.8.330 (the monk's Movement Techniques, real-play telemetry): the creatures a move does not provoke from, when the
 *  card names them by what they are rather than as the power's target — "from the first enemy you move away from"
 *  (Open the Gate of Battle: `first`, the first enemy whose adjacency the walk leaves), "when moving away from enemies
 *  adjacent to you at the start of this movement" (Feigned Opening: `adjacentAtStart`), "from prone enemies" (Strike
 *  the Avalanche: `condition`). Every other enemy is provoked as usual. */
export interface NoProvokeAmong { first?: true; adjacentAtStart?: true; condition?: ConditionKind }

/** Update 1 (S5, move.shiftBeforeAfter / attack.multiHit): WHEN a move rides an attack — "Before the attack, you
 *  teleport to a square adjacent to the target" (`before`: the compiler lifts it into `PowerDef.before` and the
 *  engine moves the actor after the action is paid and before the attack is declared; the legality check reaches
 *  that far), "After the attack, you shift half your speed" (`after`: the Effect line's ordinary place), "Shift 1
 *  square before or after you attack" (`either`: the seat is asked when the power is used, the brain moves first
 *  when the target is out of reach and after otherwise), "you can shift 1 square after each attack" and "After
 *  the first attack and after the second attack, you can shift 1 square" (`afterEachAttack` / `afterFirstAttack`:
 *  `PowerDef.betweenAttacks`, applied between the swings of one use). */
export type MoveTiming = 'before' | 'after' | 'either' | 'afterEachAttack' | 'afterFirstAttack';

/** 0.8.306 (Salamander Charge; also Fire Walk and the monk's Steps of Grasping Fire): the zone a
 *  move LAYS BEHIND IT — "The squares you leave become a zone that lasts until the end of your next turn",
 *  "Each square you leave during that movement becomes a zone", "each square you leave is filled with fire".
 *  Its cells are the squares the mover left on the way, never the one it ends in, so it belongs to the move and
 *  is placed when the move lands (a standalone `zone` effect would be placed at the square the move STARTS in,
 *  before a single step, which is what the compiler used to emit). */
export interface MoveTrail { effects: ZoneEffects; duration: Duration | DurationShorthand; label?: string }

/** 0.8.353 (T-WARLORD-C): the limits a card prints on WHICH creature its subject may be, beyond side and distance —
 *  "one ally YOU CAN SEE" (Opening Shove; `sight: 'userSees'`, judged from the user's squares by the engine's sight), "an
 *  ally WHO CAN SEE YOU" (`'seesUser'`), "one ally IN BURST" (`loe`: line of effect from the user, as a burst's squares
 *  are), "one ally OTHER THAN THE TRIGGERING ALLY" (`notTriggering`), "one ally ADJACENT TO THE TRIGGERING ENEMY"
 *  (`adjacentToTriggering`). Read by engine/pickRules1106.ts wherever the subject's candidates are listed. */
export interface PickRules { sight?: 'userSees' | 'seesUser'; loe?: true; notTriggering?: true; adjacentToTriggering?: true }
/** 0.8.353 (T-WARLORD-C): fields every effect may carry (`Effect` is this AND one of the kinds below). */
export interface EffectCommon1106 { pickRules?: PickRules }

export type Effect = EffectCommon1106 & (
  /** Multiple components treated as one effect for saving throws (RC 227). */
  | {kind:'saveGroup'; conditions:ConditionKind[]; saveBonus?:number; effects?:Effect[]; ongoing?:{amount:number; type:string}; aftereffect?:Effect[]; onFailedSave?:Effect[]; who?:EffectWho}

  /** `except` (S5, attack.targetingRule): "each enemy within 3 squares of you other than the target", "each enemy
   *  in the blast other than the target" — the subject's set less the power's target. */
  /** `except: 'hitThisList'` and `prefer: 'target'` (0.8.301, schema 68 — Flurry of Blows' "one creature" / "one or
   *  two creatures" at Melee 1): a one-creature pick that skips every creature this effect list already damaged
   *  (the second of "one or two" is a DIFFERENT creature), and one whose engine pick and chooser default is the
   *  attack's own target when it is still standing and in reach (the hit creature first; anything else when it
   *  died to the hit, which is when the seat wanted the flurry to finish the neighbour). */
  | { kind: 'damage'; damage: DamageSpec; who?: EffectWho; except?: 'target' | 'hitThisList'; prefer?: 'target' }
  | { kind: 'condition'; condition: ConditionKind; aftereffect?:Effect[]; duration: Duration | DurationShorthand; data?: ConditionData; who?: EffectWho; except?: 'target' }
  /** `ability` (S3, damage.ongoingSpecial): "ongoing damage equal to 5 + your Strength modifier" — `amount` is the
   *  flat half (0 when the text gives none) and the ability modifier is added when the effect lands. */
  | { kind: 'ongoing'; duration?:Duration; amount: number; type: string; ability?: AbilityKey; abilityFactor?: number; aftereffect?: Effect[]; who?: EffectWho }
  /** Update 1 (S3, damage.ongoingSpecial): changes the ongoing damage ALREADY on the subject — "the ongoing damage
   *  increases to 10" (`to`), "increases by 5" (`by`), "it can't make a saving throw against the ongoing damage on
   *  that turn" (`noSave`). Applies to the subject's ongoing-damage effects; with none there it does nothing. */
  | { kind: 'ongoingChange'; to?: number; by?: number; noSave?: boolean; who?: EffectWho }
  /** Update 1 (S5, move.forcedSpecial): `squares` may be the target's speed ("you push the target its speed") or
   *  `any` when the text prints no count and a destination instead ("You pull the target to a square adjacent to
   *  you"); `ability` adds that modifier of the actor's ("a number of squares equal to 3 + your Wisdom modifier");
   *  `destination` is where the movement must end ("into a square adjacent to you" — Unbalancing Parry). */
  /** 0.8.312 (schema 75, Centered Flurry of Blows): "you slide it 1 square to a square adjacent to you, OR 1 square
   *  in any direction if the target wasn't targeted by the triggering attack" — the destination binds only a
   *  creature the triggering attack targeted (`destinationOnlyIfTargeted`); any other creature the rider reaches
   *  moves the printed count with no destination. Read against the trigger env's `attackTargetIds`. */
  | { kind: 'forcedMove'; move: ForcedMoveKind; squares: MoveSquares; ability?: AbilityKey; chooser?: 'attacker' | 'engine'; who?: EffectWho; destination?: MoveDestination; /** 0.8.351 (O-GRAMMAR-B item 4): the creature, conjuration or zone an `adjacentToNamed` / `inNamedZone` destination names. */ anchorName?: string; destinationOnlyIfTargeted?: boolean; except?: 'target' | 'hitThisList'; prefer?: 'target'; timing?: MoveTiming;
      /** 0.8.318 (round 3): a ROLLED distance — "push that creature 1d4 + 2 squares" is `dice: '1d4'` + `squares: 2`, rolled when it lands. */
      dice?: string;
      /** 0.8.351 (O-CONJ-B — Static Mote Attack's Augment 1: "one target is pulled 1 square toward the center of the burst"):
       *  a hit rider that moves ONE creature the attack hits, not each — the first enemy of the attacker hit (once per use). */
      oneTarget?: true }
  /** The amount is `amount` + `dice` + (`ability` × `abilityFactor`) + (`surge` ? the subject's healing surge
   *  value : 0), or the triggering attack's damage when `ofDamage` is set. `surge` spends a healing surge and
   *  heals its value UNLESS `noSurgeSpent` (S3: "regains hit points as if it had spent a healing surge",
   *  "equal to his or her healing surge value" — the value is healed, no surge leaves the sheet). `asTempHp`
   *  makes the whole amount temporary hit points (`tempHp` stays the flat-only spelling). `noHitPoints` keeps the
   *  surge spent but restores nothing ("you spend a healing surge but regain no hit points"). */
  | { kind: 'heal'; surge?: boolean; amount?: number; dice?: string; tempHp?: number; /** Battlerager Vigor: combine this feature grant with the actual temp hp granted by the same power, then keep the higher result against existing temp hp. */ stackTempHp?: boolean; who?: EffectWho; allowUnconscious?: boolean;
      /** 0.8.353 (T-WARLORD-C, Fearless Rescue: "regains an additional 1d6 hit points for every opportunity attack you provoke
       *  while moving to the target"): `dice` is rolled once per opportunity attack the USER provoked on its walk in this use
       *  (none → no extra dice). */
      dicePerOaProvoked?: true;
      /** 0.8.351 (O-GRAMMAR-A item 3 — No Surrender: "You regain enough hit points to bring you to half your maximum hit
       *  points"): the amount is what brings the subject (from 0 if below it) up to its bloodied value. */
      toBloodied?: boolean;
      /** S3 (heal.surgeValue): the healing surge value is healed but NO surge is spent. */
      noSurgeSpent?: boolean;
      /** S3 (heal.surgeValue, fix stage): how many surge VALUES are healed ("as if it had spent two healing
       *  surges"). Default 1. With `noSurgeSpent` no surge leaves the sheet however many values are healed. */
      surgeCount?: number;
      /** S3 (heal.special, fix stage): a ceiling written in surge values ("up to twice your healing surge
       *  value" — Mantle of Faith). The healed amount is capped at `maxSurges` × the target's surge value. */
      maxSurges?: number;
      /** S3 (heal.special): an ability modifier added to the amount, × `abilityFactor` (0.5 = "one-half", 2 = "twice"). */
      ability?: AbilityKey; abilityFactor?: number;
      /** Update 1 (S4, resource.pactBoon): the subject's LEVEL × this is added to the amount — "you immediately
       *  gain temporary hit points equal to your level" (Dark One's Blessing), "equal to one-half your level". */
      level?: number;
      /** S3 (heal.special): the amount equals the damage the triggering attack dealt ("temporary hit points equal
       *  to the damage it deals"). */
      ofDamage?: 'triggeringAttack';
      /** S3 (heal.special): the amount lands as TEMPORARY hit points instead of hit points. */
      asTempHp?: boolean;
      /** S3 (heal.special): the surge is spent but no hit points are regained. */
      noHitPoints?: boolean;
      /** 0.8.351 (O-ITEMS — Bolstering Weapon: "Any BLOODIED ally in the burst can also spend a healing surge"): only the
       *  subjects that are bloodied as it lands are healed (the others keep their surges). */
      onlyBloodied?: true }
  /** Update 1 (S3, heal.surgeValue): the subject regains spent healing surges ("each target regains a healing
   *  surge"); the mirror of `loseSurge`. */
  | { kind: 'gainSurge'; count?: number; who?: EffectWho }
  /** Update 1 (S3, heal.secondWind): `mode: 'use'` — the subject uses its second wind now, at `asAction`'s cost
   *  when the text names one ("you or an ally within 5 squares of you can use second wind as a free action");
   *  `mode: 'regain'` — the subject's second wind is available again this encounter ("regains the use of second
   *  wind"). */
  | { kind: 'secondWind'; mode: 'use' | 'regain'; asAction?: 'free' | 'minor' | 'move' | 'standard'; who?: EffectWho;
    /** 0.8.331 (Encouraging Boost): "… and regain additional hit points equal to your Charisma modifier" — hit points
     *  added to the second wind's own heal; the ability is the power user's. */
    bonus?: { amount?: number; dice?: string; ability?: AbilityKey } }
  /** Update 1 (S3, damage.type): the power's damage type is CHOSEN when it is used ("choose cold or radiant
   *  damage", "Choose cold, fire, lightning, or thunder"). The seat picks one of `any` and every damage the power
   *  deals whose `type` is empty uses it. */
  | { kind: 'chooseDamageType'; any: string[]; who?: EffectWho }
  /** Update 1 (S3, damage.type): the subject's damage becomes this type instead of its normal one ("all damage
   *  dealt by this power is fire damage", "deal poison damage instead of its normal damage type"). */
  | { kind: 'setDamageType'; type: string[]; duration?: Duration | DurationShorthand; who?: EffectWho }
  /** 0.8.348 (D-WEAPONS): "All damage dealt by this weapon is lightning damage. Another free action returns the damage to
   *  normal." — switches the retype of the item's weapon on, or off again (`toggle`), as a labelled condition on the user
   *  (`ConditionData.retype`; engine/damageRetype.ts). */
  | { kind: 'damageRetype'; to: string; item: string; toggle?: true;
      /** 0.8.351 (O-WEAPONS): the retype's reach (engine/damageRetype.ts `RetypeScope`) — the attack kinds, keywords or
       *  implement attacks it covers, whether it binds to the item's own attacks (absent = bound), "the next attack" only,
       *  a second type ("acid damage and poison damage"), and a clock other than the encounter (Sunwrath's turn). */
      scope?: RetypeScope }
  /** 0.8.351 (O-WEAPONS — Master's Blade: "Until the end of the encounter, while you wield this weapon, you can have two
   *  stances active at the same time"): the user may hold `slots` stances while it wields `item` (engine/stanceSlots.ts). */
  | { kind: 'stanceSlots'; slots: number; item: string }
  /** `while` (S3, condition.grantCAAll): the grant holds only while the subject has that condition ("you have
   *  combat advantage against the target while it is slowed by this attack"); `duration` is the outer cap. */
  /** 0.8.339 (Unseen Shot): "You remain hidden if you have any cover or concealment" — fired at the miss, read by the
   *  attack's reveal: the user stays hidden when the attack's target has it under cover or concealment
   *  (`CombatantHistory.remainHiddenAttack`). */
  | { kind: 'remainHidden'; ifCoverOrConcealment?: boolean }
  | { kind: 'grantCA'; duration: Duration | DurationShorthand; who?: EffectWho; /** Who gains the advantage (default everyone). 0.8.318 (round 3): `companion` = the actor's beast (or animal) companion alone. */ to?: 'attacker' | 'ownerSide' | 'all' | 'companion'; while?: ConditionKind; except?: 'target';
      /** 0.8.318 (round 3): "…for the secondary attack" — spent by the beneficiary's next attack against the holder. */
      once?: boolean }
  /** `max` (S6, condition.markMulti): "you mark one or two enemies adjacent to you" — at most that many of the
   *  subject set (the engine's nearest; a seat's pick is Phase 9's). */
  | { kind: 'mark'; duration: Duration | DurationShorthand; feature?: string; who?: EffectWho; max?: number }
  | { kind: 'designate'; which: 'quarry' | 'curse' | 'oath' | 'shroud'; who?: EffectWho }
  /** Update 1 (S5): `squares` widened to `MoveSquares`; `ability` = "a number of squares equal to your Wisdom
   *  modifier" (Invigorating Stride); `timing` = when the move rides its attack; `except` = "each enemy … other
   *  than the target". A shift never provokes; a `move` provokes unless `noProvoke` (`'target'` = not from the
   *  target of this attack: "you do not provoke an opportunity attack from the target for this movement"). */
  | { kind: 'shift'; squares: MoveSquares; /** 0.8.353 (T-ALLYSHIFT): runtime only — the movers still owed this move after a seat's window (War Dance's "each ally within 5"). */ moverIds?: CombatantId[]; ability?: AbilityKey; who?: EffectWho; destination?: MoveDestination; timing?: MoveTiming; except?: 'target'; optional?: boolean;
      /** 0.8.309: this optional shift opens its window whatever the reaction setting says. Only the STANCE-EXIT
       *  shift sets it ("when you change from beast form back to your normal form, you can shift 2 squares" —
       *  Wild Shape), which has asked its seat since S6: leaving a form is the seat's move and the engine walking
       *  it away is what the permission exists to prevent. Every other optional shift is asked under the ordinary
       *  chooser gate, so a brain or an auto-reacting delve keeps the engine's pick. */
      alwaysAsk?: boolean; trail?: MoveTrail;
      /** 0.8.318 (owed round, Companion Emplacement's beast line): squares ADDED to the count, whatever it is — "it can
       *  shift 1 extra square" on "your beast companion can shift its speed". Absent = 0. */
      plus?: number;
      /** 0.8.331: the speed multiplied — "You shift up to twice your speed" (Expeditious Retreat, Sonic Burst) is `squares:
       *  'speed', times: 2`. Absent = 1. */
      times?: number;
      /** 0.8.351 (O-ITEMS — Sonic Burst: "You shift twice your speed and make the following attack at any point during this
       *  movement"): what is LEFT of the move the card's before-line began — its count less the squares that walk took
       *  (`history.lastEffectWalk`, this round). On the card's Effect line, after the attack. */
      remainder?: true;
      /** 0.8.330 (Acid Surge): WHICH creatures' spaces the shift enters matters ("You make the attack against each
       *  creature whose space you enter") — the route, not only the square it ends in, is the mover's to pick. When
       *  routes to the chosen square enter different creatures the seat picks among them (a `chooseEffect` window whose
       *  branches pin `route`); the engine's own pick enters the most enemies. */
      pathChoice?: 'entered';
      /** 0.8.330: the squares of the route a seat picked, start excluded and the end square last (runtime only). */
      route?: Cell[];
      /** 0.8.331 (tkcI0L0puFQabJEx7g7t #5 — Acid Surge, Underfoot Hustle): "You must end your movement in an
       *  unoccupied square" — no creature's space is an end square, a swarm's included (a swarm shares squares, RC: but
       *  the card says unoccupied). */
      endUnoccupied?: boolean;
      /** 0.8.348 (D-GRAMMAR item 8, Underfoot Hustle: "You can move through squares occupied by enemies"): this shift may
       *  cross enemies' squares (it still ends where it may stand) — a `custom` condition granting the
       *  `shiftThroughEnemies` trait for the rest of the user's turn, on shifts only. */
      throughEnemies?: boolean }
  | { kind: 'teleport'; squares: MoveSquares; /** 0.8.353 (T-ALLYSHIFT): runtime only — the movers still owed this move after a seat's window (War Dance's "each ally within 5"). */ moverIds?: CombatantId[]; ability?: AbilityKey; who?: EffectWho; destination?: MoveDestination; timing?: MoveTiming; except?: 'target'; /** 0.8.331: the speed multiplied (`times`), as on shift and move. */ times?: number;
      /** 0.8.349 (D-ITEMS — Eladrin Boots: "other than that provided by these boots"): the item whose power this teleport is; that item's own `teleportDistance` bonus does not reach it. */ ownItem?: string;
      /** 0.8.353 (O-LEADERS2 — Cloak of Displacement, Fey Command: "you can teleport 1 square"): offered at a seat, the mover's own square is lit (stay put). */ optional?: boolean }
  /** Movement as part of an attack ("flies up to 5 squares"): walks/flies up to N squares toward the
   *  destination; provokes like a move unless `noProvoke` (Appendix D #4/#5). */
  | { kind: 'move'; squares: MoveSquares; /** 0.8.353 (T-ALLYSHIFT): runtime only — the movers still owed this move after a seat's window (War Dance's "each ally within 5"). */ moverIds?: CombatantId[]; ability?: AbilityKey; mode?: 'walk' | 'fly'; noProvoke?: boolean | 'target'; who?: EffectWho; /** 0.8.351 (O-ITEMS): see the shift's `remainder`. */ remainder?: true; destination?: MoveDestination; timing?: MoveTiming; except?: 'target'; /** 0.8.295: "you CAN fly up to your speed" — a move the mover may decline; a seat's is never walked by the engine when it cannot be asked. */ optional?: boolean; trail?: MoveTrail;
      /** 0.8.322 (dY7uG1aNHLyMBaR74cBT — Pass Forward): "As long as you end this movement in a square adjacent
       *  to that enemy, your movement does not provoke opportunity attacks from that enemy" — the `noProvoke: 'target'`
       *  exemption holds only when the walk's planned end is adjacent to the target; a walk that ends elsewhere provokes
       *  from it like any other. Judged from the route before the first step is taken. */
      noProvokeIf?: 'endsAdjacentToTarget';
      /** 0.8.351 (O-FLIGHT-B): "If you don't end your move on solid ground, you float to the ground without taking falling
       *  damage" (Windwalker, Elusive Wind) — a flight that ends in the air with nothing holding the mover up lands it safely. */
      softLanding?: true;
      /** 0.8.330: the enemies this walk does not provoke from, named by what they are (`NoProvokeAmong`). */
      noProvokeAmong?: NoProvokeAmong;
      /** 0.8.318 (owed round): squares added to the count ("you can move 1 extra square" — Companion Emplacement). */
      plus?: number;
      /** 0.8.331: "You move twice your speed" (Racing Fire of Ulban, Valiant Rush) — the speed multiplied. Absent = 1. */
      times?: number;
      /** 0.8.351 (T-WARLORD-B, Fearless Rescue: "you can move to THE NEAREST square from which you can attack the target"):
       *  only the destination squares the cheapest walk reaches are legal (the mover's own square when it is one). */
      nearest?: boolean }
  /** Update 1 (S5, move.destinationChoice): "You swap places with the target" (Swarm Swap), "You and the target
   *  swap places" (Benign Transposition), "You teleport yourself and the target, swapping positions" (Dimension
   *  Swap — `mode: 'teleport'`). The actor and `with` (default the target) exchange squares; a teleport swap
   *  provokes nothing, a shift swap is two shifts. */
  | { kind: 'swapPlaces'; with?: EffectWho; mode?: 'shift' | 'teleport'; timing?: MoveTiming }
  /** 0.8.317 (round 2): a printed VERTICAL move — "You can fly up to 4 squares vertically and 1 square horizontally,
   *  and hover there until the end of your next turn" (Levitation), "You can move 4 squares vertically and remain
   *  there, hovering above the ground" (Levitate), Boots of Levitation. The subject rises `squares` (capped by the
   *  ceiling and a printed `limit`); `hover` is the clock that holds it up (a `hover` condition), and `softLanding`
   *  the printed "descend to the ground … without taking falling damage" (engine/altitude.ts). `direction: 'down'`
   *  is a descent. Reported, before this, as four squares along the floor would have been wrong. */
  /** Review (0.8.317 round 2): the rise is UP TO `squares` — a seat that is asked picks the height (the most is the
   *  default and what every automatic path takes). `sustain` makes the hover a sustained effect ("Sustain Move: …" —
   *  Levitate): it lasts to the end of the owner's next turn and each sustain keeps it up, moving it up to
   *  `sustainRise` squares up or down (the Sustain command's `altitude`). */
  | { kind: 'rise'; squares: number; direction?: 'up' | 'down'; optional?: boolean; hover?: Duration | DurationShorthand; softLanding?: boolean; limit?: number; who?: EffectWho;
    sustain?: 'minor' | 'move' | 'standard'; sustainRise?: number }
  /** 0.8.314 (Guardian's Counter): "You become the target of the triggering attack, in place of the
   *  ally." An interrupt payload, not an effect of its own: `compilePcPower` lifts it onto the response's
   *  `TriggerDef.interruptEffect` ('redirectToMe') exactly as a reroll is lifted, and the attack pipeline
   *  re-aims the swing at the owner and judges the same roll against ITS defence. Reaching `applyEffect` on
   *  its own (a card that prints it outside an interrupt) it is reported, never guessed. */
  | { kind: 'becomeTarget' }
  /** 0.8.331 (Skald's Armor: "The triggering enemy instead targets a creature of your choice adjacent to you"; Torture
   *  Reality: "You redirect the attack to another creature adjacent to you, other than the attacker"): an interrupt
   *  payload, lifted onto `TriggerDef.interruptEffect 'redirect'` + `redirectPick` — the triggering attack is re-aimed at
   *  a creature adjacent to the owner (never the attacker), of the kind `pick` names. */
  | { kind: 'redirectAttack'; pick: 'creature' | 'enemy' | 'ally' }
  /** 0.8.315 (Guardian's Counter): the trailing "After the attack is resolved, …" clause of an
   *  IMMEDIATE INTERRUPT's Effect line. An interrupt happens before its triggering action finishes (RC p.236),
   *  so everything the card prints runs inside the window — but this clause says the opposite, and the engine
   *  had no timing for it: Guardian's Counter's granted basic attack swung BEFORE the swing it was answering.
   *  `executeTrigger` lifts the wrapper off the response and parks `then` on the triggering attack; the attack
   *  pipeline runs it once that swing has resolved. `optional` carries the printed "you can" — the seat is
   *  offered it (an automatic seat takes it), and an attack inside it is dropped when the rules would refuse it
   *  from the square the interrupt left the owner standing in. Met outside an interrupt, `then` runs in place. */
  | { kind: 'afterTriggeringAttack'; then: Effect[]; optional?: boolean; label?: string; /** The printed clause, for the offer's own row. */ text?: string }
  /** Update 1 (S5, move.speedAndModes): a movement mode or a speed the subject gains — "You gain a fly speed of
   *  8 until the end of your next turn" (Fly), "you gain a climb speed equal to your speed" (Spider Scuttle),
   *  "you can hover" (Platinum Wings), "gain phasing" (Wraithform Blast), "you ignore difficult terrain" (Feywild
   *  Grace). `value` is the speed for fly/climb/swim/burrow/teleport (`'speed'` = the subject's own); the other
   *  modes carry none. Under a clock it is a condition (`flying` with `data.value`, `moveSpeed` with
   *  `data.moveMode`, `hover`, `phasing`, `ignoreDifficultTerrain`); on a feature with no clock the feature
   *  compiler makes it a standing trait or a `Speeds` entry. */
  | { kind: 'moveMode'; mode: 'fly' | 'climb' | 'swim' | 'burrow' | 'teleport' | 'hover' | 'phasing' | 'ignoreDifficultTerrain'; value?: number | 'speed'; duration?: Duration | DurationShorthand; who?: EffectWho;
      /** 0.8.351 (O-FLIGHT): "You have an altitude limit of 1 square" printed with the granted flight (Dustwalk) — the
       *  `flying` condition's `altitudeLimit`, a hard ceiling like a levitation's (`hoverLimitOf`). */
      altitudeLimit?: number;
      /** 0.8.351 (O-FLIGHT-B): 'When the fly speed ends, you float to the ground without taking falling damage' (Fly, Mass
       *  Fly) / 'At the end of your turn, you fall but take no falling damage' (Draconic Torrent): the granted flight's
       *  `flying` condition lands its holder safely when it ends (`ConditionData.softLanding`). */
      softLanding?: true }
  /** Update 1 (SC1, the seated ranking): a standing trait a feature's sentence names as a whole — "You ignore
   *  difficult terrain when you shift" (Wild Step), "When an effect forces you to move … you can move 1 square
   *  less than the effect specifies" and "when an attack would knock you prone, you can make a saving throw to
   *  avoid falling prone" (Stand Your Ground), "You are an undead creature" (Child of the Night). No clock: the
   *  feature compiler hoists it onto `Passives.traits`; a power's sentence has no slot for it and is reported. */
  | { kind: 'trait'; trait: TraitKey; who?: EffectWho }
  /** Update 1 (S5, move.noProvoke): a no-provoke sentence of its own — "This movement doesn't provoke opportunity
   *  attacks" (Spirit Steed), "You do not provoke an opportunity attack from the target for this movement"
   *  (Battering Ram), "This attack doesn't provoke opportunity attacks" (Retributive Weapon). The grammar folds a
   *  `move` scope onto the move that precedes it in the same text; one that stands alone lands on the subject as a
   *  `noProvokeMove` condition for the turn (`data.vsId` when `from: 'target'`). An `attack` scope becomes
   *  `PowerDef.noProvoke` in the compiler. */
  | { kind: 'noProvoke'; scope: 'move' | 'attack'; from?: 'target'; who?: EffectWho;
      /** 0.8.322 (Pass Forward): the exemption is conditional on the move ending adjacent to the creature it names —
       *  folded onto the move as `noProvokeIf: 'endsAdjacentToTarget'`. */
      ifEndsAdjacent?: true;
      /** 0.8.330: the exemption is for these enemies only (`NoProvokeAmong`) — folded onto the move as `noProvokeAmong`;
       *  with no move to fold onto the sentence is reported. */
      among?: NoProvokeAmong }
  /** Update 1 (S5, attack.targetingRule): "Choose an ally within 5 squares of you. That ally …" (Divine
   *  Bodyguard, Sentinel Strike): the pick, and the effects the sentences after it hang on the chosen creature
   *  (nested by the grammar). A seat gets a `chooseTarget` decision; the engine picks the first candidate. */
  /** pass69 (GAP-7): the printed "you can EITHER x OR y" (Command, Mountain's Stature, ~24 retained cards) is one
   *  branch, never both. `options` carries one entry per printed alternative, each with the printed words as its
   *  label and the compiled branch as `then`; `then` at the top level stays the creature-pick form's body and is
   *  empty on an options choose. Exactly one branch is applied and the log names the branch not taken. */
  /** `prefer` / `except` (0.8.301, schema 68, Flurry of Blows): on a 'oneAdjacentEnemy' pick, the attack's own
   *  target leads the list while it stands adjacent / every creature this list already damaged is left out. */
  /** `decider` (0.8.312, schema 75, Iron Resurgence): "The target … can then spend one or two healing surges" — the
   *  printed branch is the TARGET's call, not the actor's; the window opens for the target's seat (its owner's
   *  when it is an owned creature). Absent, the actor's owner decides, as before. 0.8.348 (D-LEADERS): `'subject'` — the
   *  creature the choose's `who` names ("that ally can A or B"): the ally's owner's seat is asked. */
  /** `optional` (0.8.318, Specter of Doubt): "You CAN make the following secondary attack" — the creature pick may be
   *  declined. A seat that can be asked gets the `chooseTarget` window even with one candidate, with `canDecline`; every
   *  automatic path (a timeout, `ResolveDecision`, the brain, auto reactions) still takes the engine's pick, as before. */
  /** `except: 'pickedThisList'` (0.8.322, Victim of the Feywild): "teleport ONE OR TWO allies … each to different
   *  squares" — the second pick leaves out every creature an earlier pick of this list already chose
   *  (`EffectEnv.pickedThisList`, carried across a seat's window like the hit list). */
  | { kind: 'choose'; who: EffectWho; then: Effect[]; options?: Array<{ label: string; then: Effect[] }>; prefer?: 'target'; except?: 'hitThisList' | 'pickedThisList'; decider?: 'target' | 'subject'; optional?: boolean;
    /** 0.8.351 (T-WARLORD-A, Battlefront Shift): the creature picked IS the card's target — "the target" in `then`
     *  names it, an ally or the user included (a creature pick otherwise rebinds `target` only to an enemy). */
    asTarget?: true;
    /** 0.8.351 (O-LEADERS, Instant Planning's Resourceful Presence line: "You can grant a different bonus to each target"):
     *  the branch pick is made once PER TARGET of the power (each branch's `eachTarget` lands on that target alone). */
    perTarget?: boolean;
    /** 0.8.351: runtime only — the one target a `perTarget` pick is about (set by the engine when it splits the pick). */
    pinTargetId?: CombatantId;
    /** 0.8.351 (Shared Healing's willing payer): a `decider 'subject'` consent pick — when the subject is the acting
     *  creature itself (its seat already said yes), the first branch is taken without a second window. */
    consent?: boolean }
  /** Update 1 (S5, attack.basicAttackWrap): a charge made now — "You can make a charge attack against a
   *  different target" (`who: 'newTarget'`), "The target makes a charge attack as a free action" (`by`), "You
   *  charge and make the following attack in place of a melee basic attack" (`following: true` — the compiler
   *  turns it into `PowerDef.charge: 'required'` and drops the effect). `power` is what swings at the end (default
   *  the melee basic attack); the engine finds the charge path itself. */
  | { kind: 'charge'; who?: 'target' | 'newTarget' | 'triggering'; by?: EffectWho; power?: string; following?: boolean;
      /** 0.8.317 (E1, Spirit of the Ram): "If the charge attack hits, the target pushes the enemy 3 squares" — what
       *  follows a HIT of this charge's attack, from the charger's side: the charger is the actor and the creature it
       *  charged is the target. Nothing runs on a miss or when no attack was made. */
      onHit?: Effect[];
      /** 0.8.342 (nested attacks pausable): internal, never compiled from text — the creatures still owed this charge after
       *  one charger's attack parked on a seat's window (a parked remainder, `FrameOpts.then`). Overrides `by`. */
      swingerIds?: CombatantId[] }
  /** Appendix D #1: use one of the actor's own powers `times` times ("makes two claw attacks").
   *  `power` = '$mba' | '$rba' | a power name/id. `who` picks the target: the effect's target, a fresh
   *  engine-chosen legal target, or the triggering creature. `coupDeGrace` = the swing is a declared coup de grace. */
  /** Update 1 (S5, attack.freeAttackOn): `power: '$this'` = the power whose text this is ("Make the attack one
   *  more time against the same target or a different one" — Twin Panthers; `who: 'targetOrNew'` = the same
   *  target while it stands, else a fresh one); `opportunity` = the swing is an opportunity attack ("One ally
   *  adjacent to the target can make an opportunity attack against it" — Forced Opportunity). */
  | { kind: 'usePower'; power: string; attackObscurement?: AttackObscurementRelief; times?: number;
      /** 0.8.348 (F-CONJ): internal — the square the use is made from and the augment tier (its cost) it pays; set by
       *  the engine on a conjuration's follow-up window (`ConjurationThenUse`), never compiled from text. */
      fromCell?: Cell; augment?: number;
      /** 0.8.342 (nested attacks pausable): internal, never compiled from text — the swingers still owed this effect's
       *  swing after one swinger's attack parked on a seat's window (a parked remainder, `FrameOpts.then`). Overrides `by`. */
      swingerIds?: CombatantId[]; who?: 'target' | 'newTarget' | 'triggering' | 'targetOrNew' | /** 0.8.330 (Acid Surge): each creature whose space the actor's last move entered. */ 'enteredDuringMove'; coupDeGrace?: boolean;
      /** 0.8.351 (T-WARLORD-B — HZheSSKEqbAGSrVNIHjb, Vengeance is Mine: "You make A BASIC ATTACK against the
       *  triggering enemy"): the card printed "a basic attack" with no "melee"/"ranged" — either one (PHB p.287), the
       *  swinger's choice. Compiled on `power: '$mba'`; where the melee basic attack cannot reach the creature the ranged
       *  one is made, and where both can the seat is offered both (the melee first, so every automatic path is unchanged). */
      anyBasic?: boolean; /** Who swings (default the actor): "one ally adjacent to the target makes a melee basic attack". */ by?: EffectWho; opportunity?: boolean;
      /** 0.8.330 (Direct the Strike, Hypnotism and ~50 charm cards): "…makes a basic attack against an enemy (a creature)
       *  OF YOUR CHOICE [that you can see and is within 10 squares of you]" — the power's USER picks the creature the
       *  granted swing is made against (`who: 'newTarget'`), from the creatures the swinger's basic attack (or a card
       *  that stands in for it) can reach. `side` is relative to the user ('creature' includes the user's own side, as
       *  printed); `within` and `seen` are the printed limits, measured from the user; `anyBasic` = the card said "a
       *  basic attack", melee or ranged. `at` is the creature picked — set only on the branch a seat's window answers. */
      pick?: { side: 'enemy' | 'creature'; within?: number; seen?: boolean; anyBasic?: boolean; at?: CombatantId;
        /** 0.8.331 (Two-Fisted Shooter): the swing must be made with this hand's weapon ("…a ranged basic attack WITH THAT
         *  WEAPON" — the loaded hand crossbow in the off hand); the candidates are what that weapon's basic attack reaches. */
        hand?: 'main' | 'offHand';
        /** 0.8.336 (mWMj14RNZCGmueRR87X3 #1 — Bianxy's directed basic attack): the CARD the picked branch swings
         *  when the swinger has more than one basic attack that reaches the creature (the dagger's melee basic, the
         *  crossbow's ranged basic) — set only on the branch a seat's window answers, beside `at`. */
        card?: PowerId };
      /** 0.8.331 (Boltshard Crossbow +4..+6: "…against each creature in a close blast 5; a creature hit is also pushed 2
       *  squares"): what a HIT of the granted swing adds, as the swing's own hit riders. */
      onHit?: Effect[];
      /** 0.8.358: the one-use bonuses the swing CARRIES — "The ally gains a bonus to the damage roll equal to your
       *  Intelligence modifier" (Commander's Strike), "…with a +2 power bonus to the attack roll" (Leader's Instincts).
       *  They are laid on whoever swings, just before it swings (`EffectEnv.swingerId`) — so the bonus can never land
       *  on one creature and the swing be made by another, whoever picks the swinger and whenever. The grammar folds
       *  them in (`foldSwingBonuses`): a bonus printed in the same sentence as the swing, or in the one after it. */
      carries?: Effect[];
      /** 0.8.331 (Fey Strike Weapon: "You make a melee basic attack as a ranged 20 attack with this weapon"): the swing is
       *  the basic attack's own attack and damage, delivered as a RANGED attack at this range. */
      asRanged?: number;
      /** 0.8.331 ("…using this crossbow", "…with this weapon" on an item's power): the swing is made with the hand holding
       *  the item of this name (its base weapon or its enchantment), when one hand does. */
      withItem?: string;
      /** 0.8.353 (O-ITEMS2 — Psychokinetic Weapon: "Make a ranged basic attack using this weapon, even if it doesn't have the
       *  light thrown or the heavy thrown property. If the weapon doesn't have a range specified, its range is 5/10 for this
       *  attack."): the ranged basic attack is made with the item's weapon as if it were thrown — its own range when it has
       *  one, else this one (engine/itemAim1106.ts `thrownAnywayView`). */
      thrownAnyway?: { range: number; long: number };
      /** 0.8.353 (O-ITEMS2 — Twinned Spell's second use): the creature the seat aimed this use at (a `chooseEffect` branch
       *  answered; engine/itemAim1106.ts `askReuseTarget`). Absent = the engine's aim, as before. */
      aimAt?: CombatantId;
      /** 0.8.353 (T-FIGHTER15 — Storm of Blows: "you can shift 1 square and repeat the attack against another creature within
       *  reach … against a third creature within reach"): a `$this` repeat aimed at a creature THIS USE has not attacked yet
       *  (its first target and every earlier repeat's), the user's seat picking among the creatures the card can reach from
       *  where the user now stands; `side` 'enemy' when the card says "another enemy". The repeat makes the attack only — its
       *  Attack, Hit and Miss lines, not the Effect line again (engine/repeatChain1106.ts). */
      chainPick?: { side: 'creature' | 'enemy' } }
  /** Appendix D #7: the target makes a saving throw now — against the triggering effect when known, else
   *  its first save-ends effect; `bonus` adds to the roll. */
  | { kind: 'save'; who?: EffectWho; bonus?: number; against?: 'triggering' | 'any';
      /** 0.8.365 (Z2 — Tower of Iron Will, Tree of Creation, Winter's Thaw): only an effect of these kinds ("a saving throw
       *  against a dominating or stunning effect"); `ongoing` names ongoing damage of `ongoingType` when given. Nothing to
       *  roll against when the creature has none. */
      conditions?: ConditionKind[]; ongoingType?: string;
      /** 0.8.365 (Z2 — "a saving throw against an effect caused by a trap"): only an effect an object (a trap) laid. */
      sourceObject?: true;
      /** 0.8.365 (Z2 — "makes a saving throw for each such condition"): one save per matching effect. */
      each?: true;
      /** 0.8.365 (lane Z3): the sentence names the effects and not "that a save can end" ("can make a saving throw against a
       *  dominating or stunning effect", "and is slowed, immobilized … makes a saving throw") — offered against a named effect
       *  whatever its clock; a success ends it (`zoneSaveAnyEnds1206`). */
      anyEnds?: true }
  /** Appendix D #7: the triggering attack roll is rerolled (only meaningful inside an interrupt trigger).
   *  0.8.348 (D-REROLL): `bonus` is added to the NEW roll only ("the ally rerolls the attack with a +4 power bonus",
   *  "rerolls the attack with a bonus equal to your Wisdom modifier" — `bonusAbility`, the OWNER's modifier, read when
   *  the answer is made) — `engine/rerollWindow.ts`. */
  | { kind: 'rerollAttack'; bonus?: number; bonusAbility?: AbilityKey;
      /** 0.8.351 (O-REROLL-A — Serpent's Resilience "with a -5 penalty", Eyes of the Mage "with a penalty equal to your
       *  Constitution modifier"): a FORCED reroll's penalty on the attacker's new roll (the owner's modifier for
       *  `penaltyAbility`). Read at the hit stage, where a defender's forced reroll is settled. */
      penalty?: number; penaltyAbility?: AbilityKey;
      /** 0.8.351 (Serpent's Resilience: "If the second attack roll would hit, the attack is indeed a critical hit. Otherwise,
       *  the critical hit becomes a normal hit"): the reroll only CONFIRMS a critical hit — a new roll that would hit keeps the
       *  crit, one that would miss turns it into a normal hit (never a miss). */
      confirmCrit?: boolean;
      /** 0.8.351 (Serene Will: "If this attack does not deal damage, you gain a +2 power bonus to the reroll"): `bonus` counts
       *  only when the rerolled power's Hit line deals no damage. */
      bonusIfNoDamage?: boolean;
      /** 0.8.351 (O-REROLL-B — Unintended Feint: "The target can reroll the attack and has combat advantage for it"): the
       *  NEW roll is made with combat advantage — +2 when the roll as made had none, and the hit's riders see it (Sneak
       *  Attack's "combat advantage against the target"). */
      combatAdvantage?: boolean;
      /** 0.8.351 (O-REROLL-B — Serpent's Resilience: "Otherwise, the critical hit becomes a normal hit, and you can spend a
       *  healing surge as a free action"): with `confirmCrit`, the defender spends a healing surge after an unconfirmed crit
       *  (once the attack has resolved, its damage taken). */
      surgeIfUnconfirmed?: boolean }
  /** 0.8.348 (D-REROLL): "reroll the damage (roll)" — the hit's base damage dice are rolled again before the damage lands,
   *  in the attacker's own hit window; `keep` 'second' uses the new roll ("must use the second result"), 'higher' the
   *  better of the two ("use either result"). Read off a trigger's effects by `engine/rerollWindow.ts`; elsewhere there
   *  is no damage roll to answer. */
  | { kind: 'rerollDamage'; keep: 'second' | 'higher';
      /** 0.8.351 (O-REROLL-B — `engine/damageReroll.ts`): WHICH dice are rolled again. Absent / 'all' = the whole damage
       *  roll (0.8.348); 'one' = one die (Luckbender Gloves, the Raven Queen's Shroud — the die that gains most on
       *  average); 'each' = any of the dice ("reroll each damage die once", "as many of the damage dice as you like" —
       *  the dice under their average); 'atMost' = every die showing `atMost` or lower (Silver Exorcism, Brutal Arrows),
       *  rolled again until it shows more when `until` ("You keep rerolling a die until …"). On a critical hit only the
       *  extra critical dice can be rerolled (decision 24: the maximized dice have nothing to gain). */
      dice?: 'all' | 'one' | 'each' | 'atMost' | 'upTo' | 'max'; atMost?: number; until?: boolean;
      /** 0.8.353 (O-REROLL-C — `engine/damageDicePick.ts`): 'upTo' — "reroll a number of damage dice equal to or less than
       *  the staff's enhancement bonus" (Staff of Fiery Might): at most `count` dice, each once. 'max' — the EXPLODING die
       *  (Vorpal Weapon, Leave It Dead): every die showing its maximum is rolled again and the new die ADDED (`until` —
       *  "If a reroll results in another maximum damage result, roll it again and keep adding"). */
      count?: number;
      /** 0.8.353 (O-REROLL-C — Brutal Reach, Timeless Step: "reroll any WEAPON damage die"): only the [W] dice. */
      weaponDiceOnly?: boolean;
      /** 0.8.353 (O-REROLL-C — the Raven Queen's Shroud: "This reroll does not alter the damage for other targets hit by an
       *  area or close attack"): on an area/close attack's shared roll the reroll changes only THIS target's damage — a
       *  per-target override of decision 24, offered in any target's window (the shared dice as they lie). */
      perTarget?: boolean;
      /** 0.8.351 (Damage Gambit: "If the new result is higher than the triggering damage roll's result, you deal extra
       *  damage equal to your Charisma modifier. If the new result is lower, you take psychic damage equal to your Charisma
       *  modifier"): the owner's ability modifier added to the hit on a higher reroll, taken by the owner (of `type`) on a
       *  lower one. */
      gambit?: { ability: AbilityKey; type?: string } }
  /** 0.8.330 (lane pn-damage-interrupts — Tymora's Luck, Escape Fate, Chauntea's Blessing, Thief of Fortune): "reroll the
   *  saving throw (with a +N power bonus)". Read off a trigger's effects by the failed-save window (turns.ts
   *  `failedSaveWindow`), which rolls the new die with `bonus` added; elsewhere there is nothing to reroll. */
  | { kind: 'rerollSave'; bonus?: number }
  /** 0.8.351 (O-REROLL-B — `engine/checkReroll.ts`): "reroll the (Arcana / skill / triggering) check (with a +N bonus)"
   *  — the failed check's d20 again; 'second' keeps the new die, 'higher' the better (`bonus` rides the new die). Read off a
   *  `skillCheckFailed` trigger's effects; elsewhere there is no check to reroll. */
  /** 0.8.353 (O-REROLL-D — Imminent Luck: "You don't expend the use of the power that gave you the reroll"): on a
   *  `rerollLower` trigger, the reroll card's use is handed back. */
  | { kind: 'keepRerollUse' }
  | { kind: 'rerollCheck'; keep: 'second' | 'higher'; bonus?: number;
      /** 0.8.353 (O-REROLL-D — Silent Shadows: "with a +1 bonus for each such ally, to a maximum of +5"): +1 on the new die
       *  per ally within `within` squares carrying the passive flag `feature`, up to `max`. */
      bonusPerAlly?: { feature: string; within: number; max: number };
      /** 0.8.353 (O-REROLL-D — Profound Flashback: "Reroll three d20s for the triggering roll, and use any result"): the
       *  reroll rolls this many d20s and keeps the best; `dazedOnDoubles` — two of them showing the same number daze the
       *  roller until the end of its next turn. */
      rolls?: number; dazedOnDoubles?: boolean }
  /** 0.8.351 (O-REROLL-B — Spur to Action, Primal Instinct, Orb of Temporal Dissonance): the initiative die rolled again
   *  before the fight's first turn, the order sorted again. `oneAllyWithin` — "one ally within N squares of you": the ally
   *  whose die came in lowest. */
  | { kind: 'rerollInitiative'; /** 0.8.353 (O-LEADERS2 — Staff of the Discerning Watcher: "can take 10 on the initiative check"): `take10` — a 10 in place of the die when the die was lower; no die rolled. */ keep: 'second' | 'higher' | 'take10'; who?: EffectWho; bonus?: number; oneAllyWithin?: number;
      /** "each ally in the burst" answered before any area is placed (a trigger at the start of the fight): the allies within
       *  the burst's size of the user. */
      within?: number }
  /** 0.8.330 (Body over Mind, Savage Comeback, Return from Death's Door: "you succeed on the saving throw"; Hope Beyond
   *  Death: "is considered to have rolled a 20 for the death saving throw" — `as20`): the failed save is a success.
   *  Read by the same window; elsewhere it has no save to answer. */
  | { kind: 'autoSave'; as20?: boolean }
  /** Update 1 (S1): an interrupt on a hit reduces the triggering damage — by a flat amount and/or an ability
   *  modifier, to half, or to nothing ("you take half damage from the triggering attack", "reduce the damage by 5").
   *  Read off a trigger's effects by the stage-two pass; elsewhere there is nothing to reduce. */
  | { kind: 'reduceDamage'; amount?: number; ability?: AbilityKey; half?: boolean; toZero?: boolean }
  /** Update 1 (S1): "gain a Fortitude defense of 25 against a single attack" — the defense is raised TO the value
   *  (never lowered) for the duration; applied as a defenseBonus of the difference. */
  | { kind: 'defenseFloor'; which: DefenseKey; value: number; duration: Duration | DurationShorthand; who?: EffectWho }
  /** Update 1 (S1): "roll twice and use either result" as a rider inside a trigger (the standing form is a
   *  `rollTwice` Modifier); the stage-one pass reads it as a reroll that keeps the higher die. */
  | { kind: 'rollTwice' }
  /** Update 1 (S1): an effect that GRANTS a trigger for a while ("Once during this encounter, you can use an
   *  immediate interrupt action when you would be hit by an attack to gain a Fortitude defense of 25 against a
   *  single attack" — the elixirs). Carried as a condition; `allTriggers` reads it like a feature's trigger. */
  | { kind: 'grantTrigger'; trigger: TriggerDef; duration: Duration | DurationShorthand; who?: EffectWho;
      /** 0.8.351 (O-REROLL-A — the granted-trigger model, `engine/grantedTriggers.ts`): how the grant is spent. Absent =
       *  the trigger's own budget words alone (every grant before this). */
      grant?: GrantUse;
      /** 0.8.351 (O-CONJ-A — Fire Hawk: "you can use the Fire Hawk Attack against the target"): the granted trigger is the
       *  NAMED card's own (its trigger bound to this power's target, its use the card) — `engine/provokeFollowUps.ts`
       *  `fromCardTrigger`; `trigger` is only the fallback label when the card is not on the bar. */
      fromCard?: string;
      /** 0.8.351 (O-GRAMMAR-C item 4, Seed of Chaos): "until the end of YOUR next turn" inside the granted trigger's response is
       *  the GRANTER's clock — every `eont` in it is bound to the granting creature when the grant lands. */
      granterClock?: true }
  /** Schema 61: "you can move through one or two enemies' spaces during each of your turns" (Thunder Hooves
   *  Rage) — a `passThroughEnemies` condition with a per-turn budget of distinct enemies crossed. */
  | { kind: 'passThroughEnemies'; perTurn: number; duration: Duration | DurationShorthand; who?: EffectWho }
  /** Appendix D #11: damage equal to the damage the triggering attack dealt (Mind Spike). */
  | { kind: 'echoDamage'; of: 'triggeringAttack'; type?: string[]; who?: EffectWho;
      /** 0.8.353 (O-GRAMMAR-E item 3 — Shade Twin: "the target takes psychic damage equal to HALF the damage you take"): half the
       *  triggering damage (rounded down). */
      half?: true;
      /** 0.8.353 (Shade Twin: "Whenever the target takes damage from this effect, roll a d20. On a 10 or higher, the effect
       *  ends."): after the echo lands, the die; at `min` or higher the granting effect ends (the grant on the actor). */
      endRoll?: { die: number; min: number } }
  /** "loses insubstantial until the end of its next turn": the trait is off while the condition lasts. */
  | { kind: 'suppressTrait'; trait: TraitKey; duration: Duration | DurationShorthand; who?: EffectWho }
  /** Session E: a conditional rider ("if the target is bloodied, it is also dazed"): `then` applies when the
   *  predicate holds for the actor/target pair, else `else`. Evaluated with the attack's context when inside one. */
  | { kind: 'when'; predicate: Predicate; then: Effect[]; else?: Effect[] }
  /** 0.8.308 (Howl of Fury, tracker 49j1tWHV0GtIrRA1a2L4): a SECOND area the card opens in the
   *  middle of a line — "You then howl in A BLAST 3 THAT INCLUDES THE TARGET. Each enemy in the blast …". Eight
   *  cards print exactly this (Howl of Fury, Thundering Howl, Harbinger of Doom, Terrifying Howl, Leaves Before
   *  the Wind, Earthen Hail, Earthen Vanguard, Earthen Fortress) and each hangs a DIFFERENT rider on it —
   *  automatic damage, a push, a slide, vulnerability, immobilisation — so the AREA is the effect and the riders
   *  are its body. The card's own `area` stays the melee swing it is: this one is placed after the hit.
   *
   *  `effects` run with `EffectEnv.areaCells` replaced by the new area's cells, so `who: 'eachEnemyInArea'` /
   *  `'eachCreatureInArea'` and `except: 'target'` resolve against it the way they do for a card whose PRINTED
   *  area is the blast. `includes: 'target'` constrains the placement: of the legal anchors the engine takes the
   *  one that covers the attack's target and catches the most enemies. The blast is never re-aimed by the seat —
   *  see the gap noted in ENGINE-SEMANTICS.md § 0.8.308. */
  | { kind: 'areaEffect'; area: AreaSpec; includes?: 'target'; effects: Effect[]; label?: string }
  /** Session E: a timed generic bonus/penalty ("until the end of your next turn, you gain a +2 power bonus to
   *  damage rolls", "+5 to Intimidate checks", "+2 to speed"): a `Modifier` carried as a `modifier` condition and
   *  collected by the same evaluation as feats and stances. `oneUse`: spent by the next matching roll of its modifier kind. */
  | { kind: 'modifier'; modifier: Omit<Modifier, 'predicate'> & { predicate?: Predicate }; duration: Duration | DurationShorthand; who?: EffectWho; oneUse?: boolean;
    /** 0.8.331 (Tactical Assault): "a bonus equal to YOUR Intelligence modifier" — the applier's modifier, added to `value` when it lands. */
    ability?: AbilityKey;
    /** 0.8.353 (T-RULES2 — Leader's Instincts, Partners in Battle, Forced Opportunity): the bonus a granted swing carries
     *  ("… can make a basic attack against the target WITH a +2 power bonus to the attack roll"). `who` is the swing's
     *  `by`; the engine never opens a creature pick of its own for it, so it lands on the creature the swing's own
     *  resolution takes (a separate pick had let the seat hand the bonus to one ally while another swung). */
    swingBonus?: boolean }
  | { kind: 'knockProne'; who?: EffectWho; except?: 'target' }
  /** 0.8.351 (O-FLIGHT): a creature UP IN THE AIR comes down (no effect on one on the ground). No `squares`: "A flying
   *  target crashes" (Stormhawk's Gambit) — it falls the whole way, its fly speed slowing the fall (DMG p.47, Crashing:
   *  "Falling while Flying"). `squares` + `gentle`: "forces that creature to gently fall 10 squares. If a descent of that
   *  distance would bring the creature to ground, it lands prone but takes no damage from the fall" (Orb of Indisputable
   *  Gravity; Skyrender's critical hit) — N squares down, unhurt, prone if it reaches the ground (engine/flightEffects.ts). */
  | { kind: 'drop'; who?: EffectWho; squares?: number; gentle?: boolean }
  /** `until` (S6, condition.durationSpecial): "The grab ends automatically at the end of your next turn." (Grappling
   *  Strike) — the grab's own clock beside the escape. */
  | { kind: 'grab'; who?: EffectWho; /** Printed escape DCs ("escape DC 16"); default = the grabber's Reflex/Fortitude. */ escapeVs?: { acrobatics: number; athletics: number }; until?: Duration | DurationShorthand; /** 0.8.353 (O-CONJ-D): "the tentacle pulls the target …, and the target is grabbed" — held from the conjuration the use is made through (engine/conjurationGrab-1106.ts). */ heldBy?: 'conjuration' }
  /** `follows` (S6, zone.special): "the zone moves with you, remaining centered on you" (`'self'`), "the zone moves
   *  with the target" (`'target'`) — the zone is re-centred on that creature whenever it moves. `endAs`: "you can
   *  end the zone as a minor action" — the `EndEffect` command at that cost. */
  | { kind: 'zone'; shape: AreaSpec; effects: ZoneEffects; duration: Duration | DurationShorthand | 'sustainMinor' | 'sustainMove' | 'sustainStandard'; label?: string; follows?: 'self' | 'target'; endAs?: 'free' | 'minor' | 'standard';
      /** 0.8.311 (Flame Seed): "the squares adjacent to the target become a fiery zone" — placed around the
       *  power's target where it stood (no re-centring, unlike `follows`), without the target's own square. */
      anchor?: 'target'; excludeCenter?: boolean;
      /** 0.8.351 (O-GRAMMAR-A item 4 — Incendiary Cloud "Sustain Minor: The zone's size increases by 1", Yan-C-Bin's Breath's
       *  d6): what each sustain of the zone does besides keeping it (`resizeZone` names this zone). */
      onSustain?: Effect[];
      /** 0.8.351 (O-GRAMMAR-C item 5 — Feylights: "Sustain Minor: … its radius shrinks by 1 square (to a minimum of burst 1).
       *  Sustain Standard: … and its radius increases by 1 square."): a card's OTHER Sustain lines — the action each costs and
       *  what that sustain does (`onSustain`); the Sustain command names one with `as`. */
      sustainAlt?: SustainAlt[];
      /** 0.8.351 (O-GRAMMAR-A item 2 — Mind's Bitter Betrayal: "enemies grant combat advantage to you, and allies gain a +2
       *  power bonus to all defenses"): the zone's clauses for a SECOND side — each a zone effect table with its own filter. */
      sides?: ZoneEffects[];
      /** 0.8.348 (D-GRAMMAR item 2, Mind's Bitter Betrayal): "or until you end the effect as a free action DURING YOUR
       *  TURN" — `endAs` on the owner's own turn only. */
      endOwnTurn?: boolean;
      /** 0.8.348 (D-GRAMMAR item 2): "Until the zone ends, you are slowed" — conditions on the owner that last exactly as
       *  long as the zone (a `while`/`inZone` clock on the zone; read only for a zone that follows its owner). */
      ownerConditions?: ConditionKind[];
      /** 0.8.348 (D-GRAMMAR item 5, World in Winter): "At the end of your turn, if you hit at least one enemy with a divine
       *  attack power that turn, the zone's size increases by 1 square (to a maximum of a close burst 5 zone)". */
      grow?: ZoneGrow }
  /** Update 1 (S6, stance.aura): an aura the subject GRANTS for a while — "You activate an aura 1 that lasts
   *  until the end of the encounter. Enemies grant combat advantage and cannot shift while in the aura." (Briar
   *  Thicket), "you gain an aura 2 that lasts until the end of your next turn" (Granite Shield), "you create an
   *  aura 1 that lasts as long as the form does" (`duration: 'stance'`). The sentences that name the aura are its
   *  body (`ZoneEffects`, the same table zones use); it rides an `aura` condition whose clock takes it off. */
  | { kind: 'aura'; radius: number; effects: ZoneEffects; duration: Duration | DurationShorthand; label?: string; who?: EffectWho;
      /** 0.8.331 (tkcI0L0puFQabJEx7g7t #2 — Wildfire Aura): "Once per round as a minor action while you are in
       *  beast form, you can increase the aura's size by 1 (up to aura 5)" — a permission on the aura's owner that lasts
       *  as long as the aura (the engine grants it with the aura's own `inZone` clock): `by` squares a use, never past
       *  `max`; `requires` is the printed state the permission waits on (a predicate the engine judges at use). */
      grow?: { by: number; max?: number; action: 'free' | 'minor' | 'move' | 'standard'; oncePerRound?: boolean; oncePerTurn?: boolean; requires?: Predicate } }
  /** 0.8.331 (Wildfire Aura): the aura `auraId` of the user grows (or, negative, shrinks) by `by` squares, within `max`
   *  (and never under 0). Laid by the engine as the body of an `aura.grow` permission, never by the compiler. */
  | { kind: 'auraSize'; auraId: string; by: number; max?: number }
  /** S6 (stance.regeneration): "you gain regeneration 5 until the end of the encounter", "regeneration equal to
   *  3 + your Constitution modifier while you are bloodied", "the target gains regeneration 5 … or until he or she
   *  is no longer bloodied". `whileBloodied` / `whileNotBloodied` gate the tick; `ability` × `abilityFactor` adds
   *  that modifier of the ACTOR's to `amount`. */
  | { kind: 'regeneration'; amount: number; ability?: AbilityKey; abilityFactor?: number; whileBloodied?: boolean; whileNotBloodied?: boolean; duration: Duration | DurationShorthand; who?: EffectWho;
      /** 0.8.331 (Trollskin Armor): damage of these types suppresses it at the holder's next turn start. */
      unlessDamageType?: string[] }
  /** S6 (condition.custom): a restriction the engine enforces — "the target cannot stand up (save ends)", "cannot
   *  take move actions until the end of your next turn", "cannot fly", "cannot gain combat advantage", "cannot
   *  spend action points", "cannot be marked", "doesn't benefit from resistances". `text` keeps the card's words
   *  for the panel; `immuneTo` is the "cannot be slowed" half of "cannot be marked or slowed". */
  | { kind: 'restrict'; forbids: Restriction[]; against?: 'source' | 'target' | 'triggering'; attackKinds?: AttackKind[]; immuneTo?: ConditionKind[]; text?: string; duration: Duration | DurationShorthand; who?: EffectWho }
  /** S6 (condition.custom): a LABELLED effect with no mechanics of its own — "the target is affected by your shade
   *  venom (save ends)", "the target is affected by linked fortunes (save ends)". It sits on the subject as a
   *  `custom` condition with `data.label`; the sentences after it that say "while affected by …" hang their rules
   *  on it (a `while affectedBy` clock, a `target.affectedBy` predicate). */
  | { kind: 'affectedBy'; label: string; duration: Duration | DurationShorthand; who?: EffectWho;
      /** 0.8.351 (O-GRAMMAR-B item 3): the marker is a parent card's WINDOW for its child ("Until the end of your next turn,
       *  you can use the Echoing Boom Attack power") — `child` the child's name as printed, `holds` the conditions of the
       *  parent's that keep it open ("Until the mark ends"), `qualifier` a clause of the window the engine does not judge
       *  ("once per round", "against the target"). `self.powerActive` reads the marker (engine/oGrammarBEngine.ts). */
      window?: { child: string; holds?: ConditionKind[]; qualifier?: string };
      /** 0.8.351 (O-GRAMMAR-B item 3): "Sustain Minor: The effect persists." — the marker is a sustained effect. */
      sustain?: 'minor' | 'move' | 'standard';
      /** 0.8.351 (O-GRAMMAR-C item 3): the marker carries a rolled rule the engine applies to its holder (`ChanceMark`). */
      chanceMark?: ChanceMark }
  /** S6 (condition.endOrTransfer): a modifier on the saving throws against the save-ends effect this text is about
   *  — "saving throws made to end the effect take a −2 penalty" (`value: -2`), "the target takes a −2 penalty to
   *  its next saving throw against this effect" (`once`), "the target fails its next saving throw against this
   *  effect" (`failNext`). Applied to the triggering effect when known, else the newest save-ends effect this
   *  power put on the subject. */
  | { kind: 'saveModifier'; value?: number; once?: boolean; failNext?: boolean; who?: EffectWho }
  /** S6 (condition.endOrTransfer / condition.durationSpecial): a sentence that ENDS the effects before it early —
   *  "This effect ends if the target is attacked." (`attacked`, who `subject`), "This effect ends if you become
   *  unconscious." (`unconscious`, `owner`), "You can end the effect as a minor action." (`ends` with `action`),
   *  "…or until you attack" left over from a clause. The grammar folds it onto the timed effects of the same text
   *  as an `untilEvent` clock capped by the clock they had; one with nothing to fold onto is reported, never
   *  applied. It never reaches the engine. */
  | { kind: 'endWhen'; event: DurationEvent; who: 'owner' | 'subject'; action?: 'free' | 'minor' | 'standard' }
  /** Update 1 (S7, summon.conjuration / summon.spiritCompanion): what a conjuration IS beyond its square and its
   *  clock. `companion: 'spirit'` — the actor's spirit companion (Call Spirit Companion; spirit-origin powers are
   *  made from it, "adjacent to your spirit companion" measures to it; one per owner). `move` — the owner may move it
   *  (`MoveConjuration`): "As a move action, you can move the sphere up to 6 squares" (`cost: 'move'`), "When you
   *  take a move action, you can also move the spirit a number of squares equal to your speed" (`withMove`: free
   *  once per turn beside the owner's own move action, else a move action of its own). `endAs` — "or until you
   *  dismiss it as a minor action" (the `EndEffect` command at that cost). `attackable` — it can be attacked:
   *  `defenses: 'owner'` ("it uses your defenses", "you and the duplicate share your statistics"), `hp` a pool of
   *  its own ("the wall has 20 hit points"), `threshold` a single attack's damage that ends it ("If a single melee
   *  or ranged attack deals damage to the spirit equal to 10 + one-half your level or higher, the spirit
   *  disappears"; "disappears if an attack deals any damage to it" → 1). `aura` — what the conjuration does to
   *  creatures around it ("Any creature that starts its turn adjacent to the sphere takes 1d4 + Intelligence
   *  modifier fire damage": radius 1, `onStartTurn`). `blocks` — "Enemies cannot move through its space, but allies
   *  can" (`enemies`), "creatures can't enter" (`all`). */
  | { kind: 'conjure'; label: string; shape?: AreaSpec; attack?: PowerDef; duration: Duration | DurationShorthand | 'sustainMinor' | 'sustainMove' | 'sustainStandard'; attackable?: ConjurationAttackable; companion?: 'spirit'; move?: ConjurationMove; endAs?: 'free' | 'minor' | 'standard'; aura?: ConjurationAura; blocks?: 'enemies' | 'all'; placement?: { range: number; unoccupied: true };
      /** 0.8.348 (F-CONJ): see `ConjurationThenUse`, `ConjurationOriginFor`, `Conjuration.immuneToOwner`. */
      thenUse?: ConjurationThenUse; originFor?: ConjurationOriginFor; immuneToOwner?: boolean;
      /** 0.8.351 (O-CONJ-A): "You conjure THREE elemental guardians, each in an unoccupied square in the burst" — this many
       *  one-square conjurations, each in a square the seat picks (`placement`): the use's `origin` and then
       *  `AttackOptions.placements`, in order. */
      count?: number;
      /** 0.8.351 (O-CONJ-B): see `ConjurationBehaviours`. */
      seesFrom?: true; flanks?: true; oaThrough?: true; coverFor?: 'allies'; onDestroyed?: Effect[]; sustainRoll?: ConjurationSustainRoll; expend?: ConjurationExpend;
      /** 0.8.353 (O-CONJ-D): "While the prism is adjacent to you, you gain a +3 bonus to Perception checks". */
      perceptionAdjacent?: number;
      /** 0.8.353 (T-WALLS2): "The wall can be up to N squares high" (`Conjuration.height`). */
      height?: number }
  /** 0.8.351 (O-CONJ-B): a benefit the owner gains by expending one conjuration of the group (`ExpendConjuration`). The
   *  bookkeeping arm of a keybearer's benefit branch: it records the benefit as taken for this use of the power. */
  | { kind: 'conjurationBenefit'; groupId: string; index: number; at?: Cell; label?: string; then: Effect[] }
  /** 0.8.353 (O-CONJ-D): a seat's pick in a group's sustain roll — "remove one tentacle" (which), "add one tentacle to an
   *  unoccupied square within 10 squares of you" (where). engine/conjurationPicks-1106.ts. */
  | { kind: 'conjurationGroupPick'; op: 'remove' | 'add'; conjurationId: string; cell?: Cell }
  /** 0.8.353 (O-CONJ-D): `then` with one named creature as the target (a seat's pick of the "one target" a rider moves),
   *  measured from `geoFrom` when the use was made from another square. engine/oneTargetPick-1106.ts. */
  | { kind: 'onCreature'; id: CombatantId; geoFrom?: Cell; then: Effect[] }
  /** Update 1 (S7, summon.summon): a summoned creature compiled from the card. `monster` is the stat line the text
   *  gives (size, speed and modes, resistances, defense bonuses, traits) with the summoning rules' blanks left for
   *  the engine to fill from the summoner at the use (`shared`: hit points equal to the summoner's bloodied value or
   *  surge value, its defenses and abilities, no surges of its own; a summon that drops to 0 costs the summoner a
   *  healing surge). `monster.powers` are the card's special commands ("Standard action: Melee 1; targets one
   *  creature; Intelligence vs. Reflex; 1d8 + Intelligence modifier fire damage" → a PowerDef the summon uses,
   *  paid from the summoner's budget; an "Opportunity Attack" command is its opportunity action). `count` — "You
   *  summon three Medium mind weirds". `intrinsic` — the Intrinsic Nature / Instinctive Effect: what the summon
   *  does at the end of the summoner's turn when it was given no command that turn (run as the OWNER's effect with
   *  the summon as the target: "it shifts 1 square" moves the summon, "you are dazed" dazes the summoner).
   *  `symbiosis` — what the summoner has "while the summoned X is present" (a `while companionPresent` clock).
   *  `firstCommandFree` — "On the turn you summon the drake, you give the first command as part of using this
   *  power". `commandAll` — one command moves every creature this power summoned. */
  | { kind: 'summon'; label: string; monster: MonsterSetup; duration: 'encounter'; count?: number; shared?: SummonShared; intrinsic?: Effect[]; symbiosis?: Effect[]; firstCommandFree?: boolean; commandAll?: boolean;
      /** 0.8.367 (lane S): "in an unoccupied square within range" — the square the seat picks (as `conjure.placement`). */
      placement?: { range: number; unoccupied: true } }
  /** `aura`: a stance that carries an aura while it lasts (Rain of Steel: enemies starting adjacent take 1[W]).
   *  Update 1 (S6, stance.entry): `form` is the shape the card names — "You assume the X stance" (`stance`), "You
   *  enter the rage of the X" (`rage`), "you assume the aspect of X" (`aspect`), "you assume the guardian form of
   *  X" / "you change into beast form" (`form`). Entering one ends the one before it of the same shape (a stance
   *  ends the other stances, a rage the other rages). Every rider the card prints under "Until the stance ends" /
   *  "Until the rage ends" / "while you are in this form" carries the `stance` clock, which ends with it; a
   *  scoped trigger ("whenever an enemy misses you with a melee attack") rides as a `grantTrigger` on that clock.
   *  `duration` is a printed cap ("you assume the aspect of X until the end of the encounter"); a form entered by
   *  a power is LEFT by using that power again (`toggle`). A stance ends when its owner falls unconscious. */
  /** `beastForm` (0.8.305): the form this card enters is a BEAST FORM — stamped by `compilePcPower` from the card's
   *  printed Beast Form keyword, carried onto the stance condition and read by `inBeastForm`. */
  /** 0.8.306: `sourcePower` is the NAME of the card that enters this stance, stamped by the compiler. The
   *  stance's own `label` is what the sentence calls the form ("primeval bear"), which is not what another
   *  card's Requirement line names ("The power Form of the Primeval Bear must be active") — the `self.powerActive`
   *  predicate reads this. */
  | { kind: 'stance'; label: string; sourcePower?: string; modifiers: Modifier[]; aura?: Omit<AuraDef, 'id'> & { id?: string }; form?: 'stance' | 'rage' | 'aspect' | 'form'; beastForm?: boolean; duration?: Duration | DurationShorthand; toggle?: boolean; onToggleExit?: Effect[];
      /** 0.8.330 (Battlemind aspects): the augmentations the stance grants its owner's augmentable at-wills while it lasts. */
      grantAugments?: GrantedAugment[] }
  /** `which: 'attacked'` = the defense the triggering attack targets (Virtue of Prescience). */
  /** `against` (S3, condition.defenseVsType): the bonus counts only against attacks the filter matches
   *  ("a +4 bonus to AC against opportunity attacks", "+2 power bonus to AC against the target's attacks"). */
  | { kind: 'defenseBonus'; oneUse?:boolean; /** 0.8.330: "a cumulative -1 penalty" — see ConditionData.cumulative. */ cumulative?: boolean; value: number; which: DefenseKey[] | 'all' | 'attacked'; duration: Duration | DurationShorthand; who?: EffectWho; bonusType?: ModifierType; against?: AttackFilter }
  | { kind: 'attackBonus'; value: number; bonusType?: ModifierType; duration: Duration | DurationShorthand; who?: EffectWho }
  /** 0.8.359: `ifTrained` — the penalty lands only when the creature laying it is trained in that skill (lowercase);
   *  `unlessImmune` — a creature immune to that keyword ("fear") is not subject to it. Together they are the RATTLING
   *  keyword's rule (Martial Power: "If you are trained in Intimidate and you deal damage with a power that has the
   *  rattling keyword, the target takes a -2 penalty to attack rolls until the end of your next turn. A creature that is
   *  immune to fear is not subject to this penalty" — `RATTLING_EFFECT`, keywordRules.ts). */
  | { kind: 'attackPenalty'; value: number; duration: Duration | DurationShorthand; who?: EffectWho; ifTrained?: string; unlessImmune?: string;
      /** 0.8.359: the named game element the penalty IS, whichever card laid it ("Rattling") — its name in the log and
       *  its stacking key: two rattling hits on one creature are one -2 (RC p.314), each on its own clock. */
      label?: string }
  /** 0.8.359 (Overwhelming Impact: "…and that attack would slow the enemy, you can instead daze the enemy for the same
   *  duration"): the whole answer of a standing `conditionApplied` trigger whose head names the condition — the condition
   *  the owner's attack would lay is laid as `to` instead, on the same clock. It is read BEFORE the condition lands
   *  (`conditionSwapBy`, from `addCondition`) and never fired after it. */
  | { kind: 'swapCondition'; to: ConditionKind }
  /** `type` is a damage type or 'all' ("resist 10 to all damage"); `ability` × `abilityFactor` (S3) adds that
   *  modifier to `value` ("resistance to all damage equal to 3 + your Wisdom modifier", "vulnerability to all
   *  damage equal to half your Wisdom modifier"). */
  /** `against` (0.8.330, Anvil of Battle, Iron Redoubt, Resolute Shield): "resist 5 to all damage AGAINST THE TARGET'S
   *  ATTACKS" — the resistance answers only attacks made by the power's target (the condition's `vsId`). */
  | { kind: 'resist'; value: number; type: string; ability?: AbilityKey; abilityFactor?: number; duration: Duration | DurationShorthand; who?: EffectWho; against?: 'target';
      /** 0.8.365 (Z2 — Unconquered Redoubt: "resist 5 to all damage against close attacks and area attacks"): only an
       *  attack's damage of these kinds. */
      vsKinds?: AttackKind[] }
  | { kind: 'vulnerable'; value: number; type: string; ability?: AbilityKey; abilityFactor?: number; duration: Duration | DurationShorthand; who?: EffectWho; scope?: VulnerableScope;
    /** 0.8.365 (lane Z3): "or increase its vulnerability by 10" — added to one the creature has of the type (`withVulnerabilityIncreases`). */
    increase?: true }
  /** Update 1 (S3, damage.vulnerableResist): the subject takes no damage of `type` ('all' = none at all) while it
   *  lasts — the intake resolves to 0 before resistance is considered. */
  | { kind: 'immune'; type: string; duration: Duration | DurationShorthand; who?: EffectWho }
  | { kind: 'rechargeOther'; powerName: string; use?: boolean }
  /** 0.8.351 (O-GRAMMAR-C item 3, Obliterating Blaze): `aroundTarget` — the stage is measured from the bound creature's square
   *  (its `primaryTarget` origin is that creature; the creature itself is not a target), as a drop's response. */
  /** `atOrigin` (O-GRAMMAR-C item 6, Furious Immolation's "Sustain Minor: …, and you repeat the secondary attack"): the stage is
   *  placed on the origin square of the effect that makes it — the zone's centre on a sustain. */
  | { kind: 'secondaryAttack'; power: PowerDef; who: 'target' | 'newTarget' | 'aroundTarget' | 'atOrigin' }
  /** 0.8.353 (O-GRAMMAR-D): the use itself is what a card's Sustain line keeps up when the card keeps nothing else up (Echoes
   *  of Valor, Spirit of Consuming Terror: "Sustain Minor: Repeat this attack against the target") — a marker on the user on
   *  the sustain clock, carrying the use's targets (`sustainSpec.repeat` aims at them). */
  | { kind: 'sustainUse'; action: 'minor' | 'move' | 'standard' }
  /** S6 (condition.endOrTransfer / condition.markMulti): `which` widened — `'oneSaveEnds'` ("the target can end one
   *  effect on it that a save can end": the newest), `'triggering'` ("the triggering effect ends on you", "the
   *  effect ends on you" inside a trigger), `'stance'` ("the stance ends", "you return to your normal form");
   *  `['marked']` covers "you are no longer marked", "the marked condition ends", "all of the target's marks end". */
  | { kind: 'endEffects'; which: ConditionKind[] | 'all' | 'oneSaveEnds' | 'triggering' | 'stance' | 'companion'; who: EffectWho;
      /** 0.8.330 (Acid Surge): end only the conditions THIS power put there (its own label) — the shift's leave to pass
       *  through enemies ends with the shift, not a rage's standing one. */
      ownLabel?: boolean }
  /** An action returns to the subject's pool. Update 1 (S4, resource.actionEconomy): the same slot carries an
   *  action GAINED that was never spent — "You gain an extra move action this turn" (Alien Insight), "You gain
   *  an extra standard action during your next turn" (The Deluvian Hourglass). `when` says which turn the
   *  action belongs to (default this one); `count` defaults to 1. */
  /** 0.8.349 (D-ITEMS — Symbol of Victory: "You can use this power when you or an ally within 5 squares of you scores a
   *  critical hit. That character gains an action point."): one action point for the subject; `elseSelf` = the owner when
   *  `who` names nobody (the owner's own critical hit). */
  | { kind: 'gainActionPoint'; who?: EffectWho; elseSelf?: boolean }
  /** 0.8.351 (O-ITEMS — Armor of Transport augmented: "You also teleport each ally adjacent to your starting space to
   *  different squares adjacent to your destination space"): after the actor's own teleport, each ally that stood beside
   *  the square it left (`history.lastTeleportFrom`) is teleported to a different free square beside where it landed
   *  (engine/itemRules1105 `teleportAlliesAlong`). An ally with no square left stays where it is (logged). */
  | { kind: 'teleportAlliesAlong' }
  /** 0.8.351 (O-ITEMS — Gloves of Ice): the owner's item `item` switches to property `mode` (until the extended rest; the
   *  first printed property, `isDefault`, is the item's state with no switch made). */
  | { kind: 'itemMode'; item: string; mode: string; isDefault?: boolean }
  /** 0.8.351 (O-ITEMS — Shadowdance Armor: "In bright light, your space and all adjacent squares become shrouded in dim
   *  light until the end of your next turn. If you were already in dim light, your space and all adjacent squares become
   *  dark, blocking line of sight, … You can see perfectly in this area"): the light where the actor stands decides — a
   *  square of the map's dim light (`Battlefield.concealment`, the generator's or the DM's light flag) or of an obscuring
   *  zone is dim; anything else is bright. Bright → a zone of concealment (dim light) on the actor's space and the squares
   *  around it; dim → a zone that blocks sight and totally obscures (darkness). The owner sees through it (`exceptOwner`). */
  | { kind: 'lightShroud'; duration: Duration | DurationShorthand }
  | { kind: 'regainAction'; action: 'standard' | 'move' | 'minor'; count?: number; when?: 'thisTurn' | 'nextTurn'; who?: EffectWho;
      /** 0.8.330 (Timeless Locket): "…which you cannot use to make an attack" — see ActionBudget.standardNoAttack. */
      noAttack?: boolean }
  /** Update 1 (S4, resource.usage): the use this power is being spent on is refunded — "This power is not
   *  expended." (Delusions of Loyalty), "the triggering ally's attack is not expended" (No Gambit Is Wasted),
   *  "That power is not expended." (Staff of Power). `which` names whose use: the power whose text this is,
   *  the power that triggered this one, or the power an earlier clause named (`power`). A condition on the
   *  refund ("If this attack drops a target to 0 hit points, …") wraps it in a `when` effect. */
  | { kind: 'notExpended'; which: 'this' | 'triggering' | 'named'; when?: NotExpendedWhen; power?: string; who?: EffectWho }
  /** Update 1 (S4, resource.usage): a SPENT power becomes available again — "You regain the use of this
   *  power." (Oath of Enmity), "you regain the use of a fighter encounter attack power you have used during
   *  this encounter" (Fighter's Recovery), "you regain the use of an expended encounter power" (Orb of
   *  Invasive Fortune), "You regain one martial encounter attack power that you have expended" (Sign of
   *  Hope). `which: 'any'` = the seat picks one the filter matches; `count` defaults to 1. */
  /** 0.8.353 (O-REROLL-C — Bowstring of Accuracy: "You expend your fey step racial power or your use of the Lolthtouched
   *  racial trait and reroll the attack roll"): the user's first unexpended power of these names (lowercase) is expended. */
  | { kind: 'expendPower'; any: string[] }
  | { kind: 'regainPower'; /** 0.8.349 (D-ITEMS — Ring of the Radiant Storm "You regain the use of the power" after its trigger names a power; Defiling Recovery): `'triggering'` = the power whose use fired the trigger (`EffectEnv.triggeringPowerId`). */ which: 'this' | 'named' | 'any' | 'triggering'; /** 0.8.349 (D-ITEMS — Blink Shirt, Dancer's Slippers: "You regain the use of this power but cannot augment it again during this encounter"): the regained card is offered without its augment tiers for the rest of the encounter. */ noAugmentAgain?: boolean; power?: string; usage?: Array<'encounter' | 'daily' | 'utility'>; powerKind?: 'attack' | 'utility'; className?: string; /** A power SOURCE the compendium prints as a keyword ("one martial encounter attack power"). */ keyword?: string[]; count?: number; who?: EffectWho }
  /** Update 1 (S4, resource.usage): one MORE use of something already available, for a window — "Gain one
   *  additional use of Channel Divinity for this encounter." (Crusader's Weapon), "Gain an additional use of
   *  your healing word power … for this encounter." (Star of Corellon). `power` is the power or class
   *  feature named, lowercase; `count` defaults to 1. */
  | { kind: 'extraUse'; power: string; count?: number; scope: 'encounter' | 'day'; who?: EffectWho;
    /** 0.8.353 (O-LEADERS2 — Champion's Hauberk: "You expend a use of your healing word power to use your Channel Divinity
     *  class feature an additional time"): the use is PAID with one use of this power (none left: nothing gained). */
    payWith?: string;
    /** 0.8.353 (O-LEADERS2 — Champion's Hauberk, Glorious Channeler: "You can't use the same Channel Divinity power twice in
     *  the same encounter"): the pooled cards already used this encounter are not usable again. */
    distinct?: boolean }

  /** Update 1 (S4, resource.actionEconomy / resource.powerPoints): something the subject MAY do by paying a
   *  cost, rather than something that happens now — "you can take a minor action to restore 10 hit points to
   *  one ally within 2 squares of you" (Beacon of Penance), "until the end of your turn, you can use your
   *  second wind as a minor action" (Frantic Recovery — a cost phrase inside a trigger body is the COST, not
   *  an action to take now), "you can spend 1 power point to slow an enemy within 5 squares of the hurrum"
   *  (Hurrum). `action: 'none'` = "without spending an action"; `pool`/`points` = a point cost instead of (or
   *  beside) an action. `duration` is how long the option stands (absent = the rest of this turn). */
  /** 0.8.365 (lane Z3 — a zone's action, engine/zoneActs1206Engine.ts): "As a move action, you can move the zone 3 squares" —
   *  the zone moves up to that many squares (the seat picks the square, the use's `origin` or a window; the engine's own pick
   *  is the square catching the most enemies). */
  | { kind: 'zoneMove1206'; zoneId: string; squares: number }
  /** 0.8.365 (lane Z3): "slide each creature within the zone 1 square" — each creature in the zone the filter names. */
  | { kind: 'zoneEach1206'; zoneId: string; filter: ZoneFilter; effects: Effect[] }
  | { kind: 'grantedAction'; action?: 'free' | 'minor' | 'move' | 'standard' | 'none'; pool?: string; points?: number; effects: Effect[]; duration?: Duration | DurationShorthand; oncePerRound?: boolean; who?: EffectWho;
      /** 0.8.309: the permission is offered NOW rather than parked on the subject's bar for a duration — "As a
       *  free action, each ally within 10 squares of you can shift … and then spend a healing surge" (Inspiring
       *  Charge). The engine offers it to each subject's own controller (the seat may decline; a brain takes it
       *  when it is worth taking) and runs `effects` with THAT creature as the actor, keeping the power's target
       *  so "make a basic attack against the target" still names the right creature. */
      now?: boolean;
      /** 0.8.309: the subjects this grant has left to offer, bound to ids — how one window at a time is driven
       *  across several creatures. Set by the engine when it parks a window, never by the compiler. */
      only?: CombatantId[];
      /** 0.8.309: this creature's controller has already said yes; run it without asking again. */
      taken?: boolean;
      /** 0.8.330 (Wizard's Fury: "Until the end of the encounter, as a minor action once per turn, you can cast magic
       *  missile"): the permission is to use ONE OF THE SUBJECT'S OWN POWERS, by name (lowercase), at the grant's
       *  action — the engine puts a copy of that card on the bar for the duration (its targets, attack and lines;
       *  this grant's action, at will within the grant's budget). The name resolves to the card the subject
       *  actually has: the exact name, else the name before a trailing parenthetical ("Magic Missile
       *  (Pre-Errata)"), else a card whose name contains it. No such card: nothing is granted and the table says
       *  so. `effects` stays empty. */
      power?: string;
      /** 0.8.330 (Wizard's Fury): "once per turn" — the granted card's `PowerDef.oncePerTurn`. */
      oncePerTurn?: boolean;
      /** 0.8.331 (Wildfire Aura): the state the permission waits on ("while you are in beast form") — the granted card's
       *  `PowerDef.requires`, judged when it is used. */
      requires?: Predicate;
      /** 0.8.331 (Restorative Infusion's transfer): the granted card is used once (an encounter use), not at will. */
      once?: boolean }
  /** Update 1 (S4, resource.powerPoints): a use pool on the subject moves (`Combatant.usage.pools`) —
   *  "You regain 2 power points." (Alien Insight) is `+2` on 'pp', "you spend 1 power point" is `-1`. */
  | { kind: 'poolChange'; pool: string; change: number; who?: EffectWho }
  /** Update 1 (S4, skill.check): a skill check inside a power — "You can make an Intimidate check against an
   *  enemy's Will defense." (Quickened Coercion, `vs`), "Climbing the ladder requires a DC 10 Athletics
   *  check." (Force Ladder, `dc`). `success` / `failure` carry the branches the sentences after it print
   *  ("If the check succeeds, …", "If the check fails, …"); a DC the grammar cannot reduce to a number is
   *  left in `dcText` and reported (fail loud). */
  | { kind: 'skillCheck'; skill: string; dc?: number; dcText?: string; /** 0.8.317 (E1, Sudden Leap): "against a DC determined by the target's size: 15 (Medium or smaller), 20 (Large), 25 (Huge), or 30 (Gargantuan)" — the DC read off the opponent's size. */ dcBySize?: Partial<Record<CreatureSize, number>>; vs?: DefenseKey; /** "opposed by the target's Insight check", "opposed by the target's passive Insight" (Quick Change, Hellish Gaze). */ opposedBy?: { skill: string; passive?: boolean; /** 0.8.309 (Dirty Tricks): WHO opposes, when it is not the power's own target — "opposed by an adjacent enemy's passive Insight check" on a Personal card. Resolved by the engine through `resolveWho`; the creature it picks is bound as the target of the success/failure lists, so "that enemy" in them names it. */ who?: EffectWho;
      /** 0.8.331 (Hidden Strike: "If your result exceeds the passive Insight of creatures observing you, they … treat you
       *  as invisible"): ONE roll judged against EACH creature `who` names — `success` / `failure` run once per creature,
       *  with that creature as the target. */
      each?: boolean;
      /** 0.8.331: "exceeds" — the result must be higher than the passive score (a tie fails). */
      exceeds?: boolean }; success?: Effect[]; failure?: Effect[]; who?: EffectWho;
      /** 0.8.344 (SsOeLwRvZhOICiNhVotn #2 — Veiled Missile's Cunning Sneak rider, Shadow Boxer, Fade from Sight,
       *  Gloaming Cut …: "You can make a Stealth check to become hidden"): the check IS the Hide check (RC p.152) — one
       *  Stealth roll judged against each enemy's passive Perception, hidden from those it beats and against which the
       *  user may become hidden — that the card grants on its own, with no move before it and without the turn's one
       *  free Stealth check. `anyCover`: "… if you have any cover or any concealment" — any cover or concealment against
       *  an enemy is enough to hide from it (otherwise superior cover or total concealment, `canBecomeHiddenFrom`). */
      hide?: { anyCover?: boolean } }
  /** Update 1 (S4, misc.rollTable): a random table the seat resolves — "Roll a d6 … 1–2: … 3–4: …" (Cosmos
   *  Call, Chaos Cloak), "roll a d6. On a roll of 6, the bomb detonates prematurely." (Clockwork Bomb). Each
   *  row covers `min`..`max` (`max` defaults to `min`); `effects` is the row's body where the grammar could
   *  read it, `text` always keeps the printed row so a seat can show it. */
  /** 0.8.351 (O-GRAMMAR-A item 4): the size of the zone a sustain keeps (`EffectEnv.zoneId`) changes by `by` squares; a zone
   *  that comes to occupy no square ends ("If the zone occupies 0 squares, it ends" — Yan-C-Bin's Breath). */
  | { kind: 'resizeZone'; by: number; max?: number; min?: number }
  | { kind: 'rollTable'; die: string; rows: Array<{ min: number; max: number; label?: string; text: string; effects?: Effect[];
      /** 0.8.348 (D-WEAPONS, Chromatic Orb): the attack's damage type this row sets ("1. Yellow: Radiant damage, and …"). */
      damageType?: string[];
      /** 0.8.353 (O-GRAMMAR-E item 1 — Dark Invocation, Fey Invocation, Words of Protective Fate): what the row does to the
       *  TRIGGERING attack or damage, read by the granted trigger's answer (`engine/oGrammarEEngine.ts rollRowAnswers`). */
      answer?: RowAnswer }>; who?: EffectWho;
      /** 0.8.348 (D-WEAPONS, Chromatic Orb / Prismatic Bolt: "Roll a d6 to determine the attack's damage type and effect"):
       *  the table is rolled when the attack's damage is (`engine/typingTable.ts`) and its row's `damageType` is the type of
       *  the untyped damage on the same line; the row's other effects still land where the table sits. */
      typesAttack?: true;
      /** 0.8.351 (O-GRAMMAR-C item 4, Elemental Transformation Secondary Power: "Before the attack, roll a d10 to determine the
       *  attack's damage type"): ONE roll for the whole attack — every target of a burst gets the same row (a `typesAttack`
       *  table is otherwise rolled per target). */
      perAttack?: true;
      /** 0.8.351 (O-GRAMMAR-C item 4, Caiphon's Hungry Mercy: "You and each ally in burst can spend a healing surge to recover a
       *  power. Each of you choosing to do so rolls a d6."): the table is rolled by EACH subject — its row lands on that creature
       *  (`target`). `costSurge`: each spends a healing surge first; one with no surge, or with no spent power a row could give
       *  back, does not choose to (it keeps its surge). */
      perSubject?: { who: EffectWho; costSurge?: true };
      /** 0.8.348 (D-GRAMMAR item 7): the rows were printed as "On a (roll of) N (or higher), …" — a result no row covers does
       *  nothing (said as such), rather than being a gap in a numbered table. */
      elseNothing?: boolean }
  /** Update 1 (S4, item.consumableUsage): the charge is spent by consuming the item — "You drink the potion."
   *  (Potion of Clarity), "You apply the oil to one weapon." (Kinetic Oil), "You apply the poison to your
   *  melee weapon or one piece of your ammunition." (Bloodroot Poison). `applyTo` scopes what the riders
   *  after it attach to; absent = the drinker. */
  | { kind: 'consume'; what: 'potion' | 'elixir' | 'oil' | 'poison' | 'other'; applyTo?: 'weapon' | 'self' | 'object'; /** S4 stage 3: the effects printed AFTER the consume sentence, folded here by the engine when `applyTo` is 'weapon' — they ride the next hit with that weapon instead of happening now. */ riders?: Effect[]; who?: EffectWho }
  | { kind: 'removeFromPlay'; duration: Duration | DurationShorthand }
  /** Lose healing surges with no healing (a toll, a curse); counts on the delve board. */
  /** 0.8.351 (O-GRAMMAR-C item 6, Summon Thought Servant's Augment 1 command: "the servant makes a Heal check to stabilize the
   *  target or to allow the target to use his or her second wind"): the actor's First Aid on the subject (RC p.145) — a Heal
   *  check at DC 15 to stabilize, DC 10 to let it spend a surge as if it used second wind; no action of the subject's. */
  | { kind: 'firstAid'; mode: 'stabilize' | 'secondWind'; who?: EffectWho }
  | { kind: 'loseSurge'; count?: number; who?: EffectWho;
    /** 0.8.351 (O-LEADERS, Shared Healing): the surge is paid FOR this creature — it regains the surge it spent, only when
     *  the payer really lost one. */
    transferTo?: EffectWho }
  /** 0.8.351 (O-LEADERS, Elemental Breach: "choose a damage type … The choice remains until you take your next extended
   *  rest"): records the subject's choice for a feature (`Combatant.featureChoices[key]`), read by `DamageSpec.typeFromChoice`
   *  and `TriggerFilter.damageTypeChoice`. */
  | { kind: 'featureChoice'; key: string; value: string; who?: EffectWho }
  | { kind: 'custom'; text: string }
  /** 0.8.348 (D-TRAITS, Unnatural Vitality): the branch a conscious dying creature takes when its seat chooses to fall
   *  unconscious after all (the `chooseEffect` window the drop opens). */
  | { kind: 'dyingState'; state: 'unconscious' }
  /** 0.8.353 (O-FLIGHT-C): the branch a seat picked in its fall window (engine/fallWindow1106.ts) — the held landing made
   *  with the Acrobatics check (`acrobatics`), the fall guard card (`guard`, Buoyancy of Thought) or a Hop Down (`hop`). */
  | { kind: 'fallLanding'; landing: HeldLanding; acrobatics?: boolean; guard?: boolean; hop?: boolean }
  /** 0.8.353 (O-FLIGHT-C): the seat's answer to "an attack knocks you prone" with a fall guard card in hand (Buoyancy of
   *  Thought — engine/fallWindow1106.ts): `use` spends the card and the prone never lands; otherwise `prone` is laid now. */
  | { kind: 'proneGuard'; combatantId: CombatantId; use: boolean; prone?: { duration: Duration | DurationShorthand; sourceId: CombatantId | null; sourceLabel?: string; attackId?: string } }
  /** 0.8.351 (O-TRAITS, Blood Is Life): the ally's answer to the vampire's short-rest gift — `give` loses one of the actor's
   *  surges and heals the vampire its bloodied value; a no asks `next` in turn (engine/bloodIsLife.ts). */
  | { kind: 'bloodIsLife'; vampireId: CombatantId; give: boolean; next?: CombatantId[] }
  /** 0.8.353 (O-GEAR2 — Well of Death's "An ally within 5 squares of you can lose a healing surge …"): ask the allies within
   *  `within` that have a surge, nearest first, one at a time; the first yes loses its surge and marks the user with
   *  `paidLabel` for the turn; a keep asks the next (`asked` = those already asked). engine/allySurgeAsk.ts. */
  | { kind: 'allySurgeAsk'; within: number; offer: string; paidLabel: string; label: string; asked?: CombatantId[] }
  /** 0.8.351 (T-RULES): the subject stops making death saving throws until it takes damage — First Aid's
   *  "Stabilize the Dying" without the check, for a power, an item or a by-hand application that says so. A creature that
   *  is not dying is left alone (noted). */
  | { kind: 'stabilize'; who?: EffectWho }
  /** 0.8.331 (Restorative Infusion: "As a minor action, the target can transfer any number of these temporary hit points to
   *  an ally within 5 squares of him or her"): the actor's temporary hit points — at most `max`, the amount the granting
   *  line gave ("these") — leave it and land on `who` as temporary hit points (which do not stack: the ally keeps the
   *  higher). "Any number" is the actor's choice; the engine moves them all (a partial transfer is by hand). */
  | { kind: 'transferTempHp'; max?: number; who?: EffectWho;
      /** 0.8.351 (O-ITEMS — Restorative Infusion: "transfer ANY NUMBER of these temporary hit points"): the number the seat
       *  chose (a `chooseEffect` window opened by the transfer itself, every automatic path passing them all). */
      amount?: number });

/** Who a zone's or an aura's field applies to. */
export type ZoneFilter = 'enemy' | 'ally' | 'creature' | 'allyOrSelf' | 'self';

export interface ZoneEffects {
  /** Applies when a creature enters (once per turn) or starts its turn inside. */
  onEnter?: Effect[];
  /** 0.8.330 (lane pn-wrong-auto-2, Hail of Crystals): "enters OR MOVES WITHIN the zone" — a step within the zone answers
   *  `onEnter` too. Without it only a step from outside is an entry. */
  movesWithin?: true;
  /** 0.8.330 (Cloud of Daggers, Wall of Fire, Stinking Cloud …): "A creature can take this damage only once per turn" —
   *  the enter, start-of-turn and end-of-turn ticks share ONE receipt per creature per turn (`Zone.tickedThisTurn`). */
  oncePerTurn?: true;
  /** 0.8.363 (lane T2 item 5 — Hunger of Hadar: "can only take this damage once per round"): the enter, start and end ticks
   *  share ONE receipt per creature per ROUND (any turn of it). */
  oncePerRound?: true;
  onStartTurn?: Effect[];
  onEndTurn?: Effect[];
  /** 0.8.363 (lane T2 item 5 — Rain of Colorless Fire, Rain of Fire Needles: "AT THE START OF YOUR TURN, each creature
   *  within the zone takes 3d10 + your Wisdom modifier fire damage"): at the start of the zone OWNER's turn, every creature
   *  inside that the filter matches (`filters.onOwnerStartTurn`, else `filter`). These had ticked at the start of each
   *  creature's own turn. */
  onOwnerStartTurn?: Effect[];
  /** 0.8.363 (T2 item 5 — Living Caltrop Swarm: "any creature within the zone AT THE END OF YOUR NEXT TURN takes …"): at
   *  the end of the owner's turn, before the zone's own clock ends it. */
  onOwnerEndTurn?: Effect[];
  /** 0.8.363 (T2): the owner-turn tick names the owner's NEXT turn — never the turn the zone was made in. */
  ownerTickNext?: true;
  /** While inside: attack penalty (a magnitude or a negative number — both
   *  mean a penalty), concealment, difficult terrain, blocks LoS. */
  attackPenalty?: number;
  concealment?: boolean;
  difficult?: boolean;
  /** 0.8.351 (O-FLIGHT): the zone's difficult terrain reaches fliers too — "The zone is also difficult terrain for flying
   *  creatures" (Swarming Bats), "This difficult terrain also affects flying enemies" (Song of Sublime Snowfall). Without
   *  it a creature moving by flight passes over a zone's difficult terrain (RC p.210: "Terrain on the ground does not
   *  affect a flying creature"). */
  aerial?: boolean;
  /** 0.8.351 (O-FLIGHT-B): "A creature that starts its turn in your aura loses its fly speed until it starts its turn
   *  outside your aura" (Earth-Binder) — read and kept by engine/flightB1105.ts at the start of each creature's turn. */
  groundsFliers?: true;
  /** 0.8.351 (O-FLIGHT): the extra squares each zone square costs to enter when it is more than difficult terrain's 1 —
   *  "Each square within the zone requires 2 extra squares of movement to enter. Creatures ignore this effect while
   *  flying." (Primal Morass). Read with `difficult` (who it hinders, fliers exempt unless `aerial`). */
  extraCost?: number;
  blocksSight?: boolean;
  /** 0.8.353 (O-ITEMS2, plan decision 11): the light the zone's squares are in while it stands — "a zone of darkness"
   *  (dark: total concealment from a viewer without darkvision), "a zone of dim light" (dim), "a zone of bright light"
   *  (bright: lights dim or dark squares; magical darkness still wins). An aura's light is not read. lightVision1106.ts. */
  light?: 'bright' | 'dim' | 'dark';
  /** RC p.220 "Obscured Squares": a TOTALLY obscured square gives the creature in it total concealment
   *  ("squares within it are totally obscured" — the drow's Cloud of Darkness). The zone's cells join the
   *  terrain's `totalConcealment` set for as long as it stands. */
  totalConcealment?: boolean;
  /** The printed exemption for the creature that made it — "The cloud blocks line of sight for all creatures
   *  except you", "You are immune to these effects" (Cloud of Darkness, FRPG). The owner is not blinded by its
   *  own zone, and its own line of sight is not blocked by it; everyone else's is. */
  exceptOwner?: boolean;
  /** Who the effects apply to: enemies of the owner, allies, everyone. S6: `allyOrSelf` — "you and your allies
   *  gain a +2 power bonus to AC while within the zone" (the owner stands inside its own zone or aura too);
   *  `self` — the owner alone ("you have partial concealment against enemies in the aura"). */
  filter?: ZoneFilter;
  /** Appendix D #2: per-field filters (Vexing Cloud penalises enemies AND conceals allies); a field
   *  without its own filter falls back to `filter`. */
  filters?: Partial<Record<'onEnter' | 'onStartTurn' | 'onEndTurn' | 'onSurge' | 'attackPenalty' | 'concealment' | 'difficult' | 'whileInside' | 'grantCA' | 'onLeave' | 'onOwnerStartTurn' | 'onOwnerEndTurn' | 'move' | 'onEndMove' | 'ignoreTerrain', ZoneFilter>>;
  /** 0.8.353 (O-GRAMMAR-E item 3 — Herald the Storm Unleashed, Call Lightning, Cerulean Cage: "Any creature that leaves the zone
   *  takes 5 thunder damage"): what a creature's own step out of the zone does to it (`engine/oGrammarEEngine.ts leaveZoneStep`).
   *  Forced movement and teleports out of the zone are not hooked. */
  onLeave?: Effect[];
  /** 0.8.353 (O-GRAMMAR-E item 3 — Shadow Mire: "Any creature that tries to leave the zone must roll a d20. On a 10 or higher, it
   *  cannot leave the zone during its current turn and its movement ends."): the roll a creature's own step out of the zone
   *  makes; at `min` or higher the step is refused, the move ends, and the zone holds it for the rest of its turn. */
  leaveHold?: { die: number; min: number };
  /** Update 1 (S6, zone.special / stance.aura): what a creature the filter matches HAS while it stands inside —
   *  "You and your allies gain a +2 power bonus to AC while within the zone" (a `modifier`), "you and your allies
   *  have cover while within the zone" (a `condition`), "while within the zone, you and your allies are
   *  insubstantial", "enemies cannot shift while in the aura", "enemies in the zone cannot regain hit points",
   *  "creatures in the aura have vulnerable 5 to weapon attacks". The engine applies each with a `while inZone`
   *  clock when the creature is inside (`syncZoneOccupancy`) and the clock ends when it is not. `filters.whileInside`
   *  names who (default `filter`). */
  whileInside?: Effect[];
  /** Appendix D #8: applies to a creature inside that spends a healing surge. */
  onSurge?: Effect[];
  /** Appendix D #20 (Defender Aura): the attack penalty is waived when the attack includes the aura's
   *  owner (or any ally carrying an aura with the same label); marked enemies are exempt. */
  unlessTargets?: 'auraOwner';
  exemptIfMarked?: boolean;
  /** Creatures the filter matches grant combat advantage to the owner's side while inside ("any enemy in the zone grants combat advantage to you"). */
  grantCA?: boolean;
  /** Resistances / a save bonus for creatures inside that the filter matches ("any ally within the aura gains resist 5 lightning"). */
  resist?: Array<{ type: string; value: number }>;
  saveBonus?: number;
  /** 0.8.348 (D-LEADERS, Strength in Numbers): the save bonus is COUNTED when the save is rolled — the allies adjacent to
   *  the aura's owner (`saveBonus` is ignored when this is set). */
  saveBonusPer?: 'ownerAdjacentAllies';
  /** 0.8.306: how much of a creature has to be in the zone for it to count as inside. `'any'` (the default,
   *  and every card that does not print otherwise) is one footprint square touching the zone — the reading
   *  every zone has had. `'entire'` is the printed "any creature ENTIRELY WITHIN the cloud" (Cloud of
   *  Darkness, FRPG p.140): every square of the creature's footprint must be a zone square, so a Large
   *  creature straddling the edge is not blinded and a Medium one is unaffected either way. Read by
   *  `parseZoneText` from the "entirely/wholly within" wording and judged by `insideZone`. */
  occupancy?: 'any' | 'entire';
  /** 0.8.353 (O-MOVE-HEADS — Realm of Battle: "While within the zone, any enemy … provokes opportunity attacks when it shifts"):
   *  a creature the filter matches provokes opportunity attacks (from every enemy that threatens it) when it shifts inside. */
  shiftProvokes?: ZoneFilter;
  /** 0.8.353 (T-WALLS2): "heavily obscured" (RC p.220, PHB p.281 — heavy fog, thick smoke): a creature in such a square
   *  has total concealment from a viewer that is not adjacent to it and partial concealment from one that is; darkvision
   *  and low-light vision do not see through it (it is not darkness), blindsight and tremorsense do. Read by
   *  heavyObscured1106.ts. Before 0.8.353 the grammar read it as `concealment` (partial, from everyone). */
  heavyObscured?: true;
  /** 0.8.353 (T-WALLS2): "The wall can be up to N squares high" — how many squares up the wall (zone or conjuration)
   *  stands from the ground under it. A creature whose column is wholly above it is not in it and is not blocked by it. */
  height?: number;
  /** 0.8.353 (T-WALLS2): the SIGHT half of a solid wall (Lord Soth's Wall of Ice, Glacier Wall, Wall of Sound): a
   *  `blocksSight` zone laid by the same use on the wall conjuration's squares. It loses a square when the wall does, and
   *  ends when the wall ends (engine/wallSquares1106.ts); its own clock is the encounter. */
  wallSight?: true;
  /** 0.8.365 (lane Z2 — zoneGaps1206.ts): what creatures ANYWHERE gain from the zone, judged at the roll: "You and your allies
   *  gain a +2 power bonus to damage rolls against enemies in the zone" (`targetIn`, `targetOf 'enemy'`), "Your allies have
   *  concealment against enemies that are within the zone" (by enemies, `selfIn`, `targetOf 'ally'`), "While your spirit
   *  companion is within the zone, your spirit powers gain a +3 bonus to damage rolls" (`companionIn`). `by` names who carries
   *  it (relative to the owner, as `filter`); each `modifier` effect rides a `zone` predicate stamped with this zone's id, on a
   *  clock that holds while the zone stands (engine `syncZoneOccupancy`). */
  grants?: ZoneGrant[];
  /** 0.8.365 (Z2): every field of this table holds only for the creatures that match — "Any UNDEAD creature that ends its
   *  turn in the zone", "Any BLOODIED ally who starts …", "Any enemy MARKED BY YOU that enters …", "DAZED creatures cannot
   *  leave …", "a creature VULNERABLE TO RADIANT damage" (judged by `zoneFilterMatches`, with the owner as "you"). */
  only?: ZoneOnly;
  /** 0.8.365 (Z2): movement at the zone's edge, for the creatures `filters.move` (else `filter`) names — judged by the
   *  engine's step (engine/zoneMove1206.ts):
   *  `noEnter` "cannot (willingly) enter the zone" (its own move); `noLeave` "cannot (willingly) leave the zone" (its own
   *  move); `noLeaveAny` "No creature can leave the zone by any means, including forced movement and teleportation";
   *  `noTeleportIn` "cannot teleport into the zone"; `noForcedIn` "can't be pulled, pushed, or slid to a square within the
   *  zone"; `stopOnEnter` "Any enemy that enters the zone ends its current movement" ('square': "enters A SQUARE within the
   *  zone, its move ends" — every square); `leaveCost` "Leaving the zone costs enemies 2 extra squares of movement";
   *  `enterCost` "must spend 2 extra squares of movement to enter the zone"; `closerCost` "If willingly entering a square
   *  within the zone would bring an enemy closer to you, entering that square costs 1 extra square"; `noCharge` "When any
   *  enemy charges, its movement cannot include any square of the zone"; `ignoreTerrain` "can ignore difficult terrain in
   *  the zone" (who `filters.ignoreTerrain`). */
  noEnter?: true;
  noLeave?: true;
  noLeaveAny?: true;
  noTeleportIn?: true;
  noForcedIn?: true;
  stopOnEnter?: true | 'square';
  leaveCost?: number;
  enterCost?: number;
  closerCost?: number;
  noCharge?: true;
  ignoreTerrain?: true;
  /** 0.8.365 (Z2): "Any creature that ends its move in the web is immobilized (save ends)", "When a creature other than you
   *  ends its movement within the zone, you can slide that creature 3 squares" — at the end of a creature's own move inside. */
  onEndMove?: Effect[];
  /** 0.8.365 (Z2 — Witch Thorns): "when any enemy attempts to leave a square in the zone, the creature must succeed on a saving
   *  throw or be immobilized until the start of its next turn" — each step off a zone square rolls a save; on a failure these
   *  land and the step is refused. */
  leaveSquareSave?: Effect[];
  /** 0.8.365 (Z2 — Corner of the Eye): "grant combat advantage to melee and close attacks" — `grantCA` only for these. */
  grantCAvs?: AttackKind[];
  /** 0.8.365 (Z2 — Wind Wall): "The zone grants superior cover against ranged attacks made through it that target AC or
   *  Reflex" — a line from the attacker to the target that crosses a zone square gives the target this cover. */
  coverThrough?: { level: 'cover' | 'superior'; attackType?: AttackKind[]; vs?: DefenseKey[] };
  /** 0.8.365 (Z2 — Brilliant Beacon): "The zone ends at the end of your turn if you are within the zone". */
  endsIfOwnerInside?: true;
  /** 0.8.365 (Z2 — Wall of Gloom): "squares adjacent to it are lightly obscured" — the ring next to the zone conceals. */
  ringConcealment?: true;
  /** 0.8.365 (Z2 — Doomlord's Advance): "Creatures in the zone OR ADJACENT TO IT" — a creature beside the zone is inside. */
  orAdjacent?: true;
  /** 0.8.365 (Z2 — Peacemaker's Lodge): "Your allies don't take this penalty while adjacent to your spirit companion". */
  penaltyExempt?: 'alliesByCompanion';
  /** 0.8.365 (lane Z3 — zoneEvents1206.ts): what the zone does at an EVENT the engine raises — "When any ally within the zone
   *  hits an enemy, that ally regains 10 hit points", "Whenever an enemy drops to 0 hit points in the zone, you and each ally
   *  in the zone regain 5 hit points", "When the zone ends, each creature within the zone takes 15 damage" (engine
   *  zoneEngine1206.ts `zoneEventsAnswer1206`, `zoneEnded1206`). */
  onEvent?: ZoneEvent1206[];
  /** 0.8.365 (lane Z3): the actions the zone gives (zoneKinds1206 `ZoneAction1206`), each with what it does read
   *  (`do`) — laid on the owner's and the occupants' bars as engine powers while the zone stands (zoneActs1206.ts). */
  acts?: ZoneAct1206[];
}

/** 0.8.365 (lane Z3): an event a zone answers (`ZoneEffects.onEvent`). The event's creature (`who`, relative to the zone's
 *  owner) and its counterpart (`other`: the creature hit, the attacker) are judged where they stand when it happens. */
export interface ZoneEvent1206 {
  when: 'hit' | 'missedAll' | 'attackMade' | 'takesDamage' | 'creatureDrops' | 'spentHealingSurge' | 'forcedMoved' | 'bloodied' | 'prone' | 'zoneEnds';
  who: ZoneFilter;
  /** The event's creature stands in the zone (`fromIn`: stood in it when a forced move began). */
  whoIn?: true;
  fromIn?: true;
  other?: ZoneFilter;
  otherIn?: true;
  fromAttack?: true;
  attackKinds?: AttackKind[];
  keywords?: string[];
  damageTypes?: string[];
  /** Who the effects land on: the event's creature, its counterpart, or every creature of `toWho` in the zone. */
  to: 'subject' | 'other' | 'inZone';
  toWho?: ZoneFilter;
  exceptSubject?: true;
  effects: Effect[];
  /** The printed sentence (the log names it). */
  text: string;
}

/** 0.8.365 (lane Z3): an action a zone gives, and what it does (`ZoneEffects.acts`; zoneActs1206.ts). */
export interface ZoneAct1206 {
  who: 'owner' | 'ally' | 'allyOrSelf' | 'enemy' | 'creature';
  action: 'free' | 'minor' | 'move' | 'standard' | 'opportunity' | 'immediate' | 'atWill' | 'any';
  text: string;
  /** What it does: move the zone; effects on the user (`self`), on one creature in the zone, or on each creature in it of
   *  `filter`; a card of the owner's by name (the card itself is used). Absent = said only (with its reason). */
  do?: { move: number; once?: 'round' }
    | { effects: Effect[]; on: 'self' | 'oneInZone' | 'eachInZone'; filter?: ZoneFilter; once?: 'round' }
    | { power: string };
  /** Why it is said and not done, when it is not. */
  why?: string;
}

/** 0.8.365 (Z2): who a zone's grant reaches and when it holds (`ZoneEffects.grants`). */
export interface ZoneGrant {
  by: ZoneFilter;
  effects: Effect[];
  /** The attack's target stands in the zone (and is of `targetOf`, relative to the zone's owner). */
  targetIn?: true;
  targetOf?: ZoneFilter;
  /** The carrier stands in the zone. */
  selfIn?: true;
  /** The owner's spirit companion stands in the zone. */
  companionIn?: true;
}

/** 0.8.365 (Z2): the creatures a zone table holds for (`ZoneEffects.only`). */
export interface ZoneOnly {
  creatureType?: string[];
  bloodied?: boolean;
  markedByOwner?: true;
  vulnerableTo?: string;
  conditions?: ConditionKind[];
}

export type TriggerWhen =
  | 'attacked' | 'hit' | 'missed' | 'bloodied' | 'firstBloodied' | 'allyHit' | 'allyAttacked'
  /** Update 2 (Track G, G-a): the owner pushes, pulls or slides a creature — the MOVER's event (subject the mover,
   *  the counterpart the creature moved), with the kind (`forcedKind`) and, from an attack, the attack's facts.
   *  `forcedMoved` is the same moment told from the moved creature's side. */
  | 'movesCreature'
  /** 0.8.358 (Track G, G-j): the owner's power or feature lets ANOTHER creature make an attack — "one ally makes a
   *  melee basic attack as a free action" (Commander's Strike, Hammer and Anvil, Direct the Strike). Fired to the
   *  granter alone (`TriggerPayload.granterId`) just before the swing, so what it gives the swinger rides that swing:
   *  subject = the swinger, other = the creature the swing is aimed at when the grant names one; `isBasic` is the
   *  granted attack's, `powerClass` the class of the GRANTING power. */
  | 'grantsAttack'
  /** Update 2 (Track G, G-b): the owner's hit added a striker feature's extra damage to its target — Sneak Attack,
   *  Warlock's Curse, Hunter's Quarry, an assassin's shrouds (`filter.strikerFeature`). Fired after the hit's damage
   *  has landed, once per feature and target, with the attack's facts. */
  | 'strikerDamage'
  /** 0.8.340 (Battle Inspiration): the owner healed an ally with a power (`powerName` filter) — fired from `heal()`. */
  | 'healedAlly'
  /** 0.8.351 (O-GRAMMAR-B item 6 — River of Life Gloves: "You succeed on a Heal check to stabilize a dying creature";
   *  Sanctified Touch): the owner's Heal check stabilized a dying creature (the Stabilize command, First Aid's stabilize).
   *  Subject = the healer, other = the creature stabilized. */
  | 'stabilizedCreature'
  /** 0.8.353 (O-GRAMMAR-E item 8 — Sanctified Touch: "When you grant a saving throw to a creature adjacent to you, that creature can
   *  also spend a healing surge"): a creature made a saving throw another granted (a power's "the target can make a saving throw",
   *  First Aid's grant-a-save). Subject = the creature that saved, `effectSourceId` = the granter. */
  | 'grantedSave'
  | 'enemyMovesAdjacent' | 'enemyLeavesAdjacent' | 'enemyEndsAdjacent'
  | 'markedEnemyShifts' | 'markedEnemyAttacksOther' | 'markedEnemyMoves'
  | 'startOfTurn' | 'endOfTurn' | 'takesDamage' | 'drops' | 'allyDrops' | 'enemyDrops'
  /** 0.8.331 (owed from 0.8.330): ANY creature dropped to 0 hit points or fewer — a hero falling dying, a monster or a hero
   *  killed, a companion dismissed at 0 (subject = the creature that dropped, other = the creature that dropped it, when
   *  known; `died` on the payload when it died, `alreadyDown` when it had dropped before). The one event every drop fires
   *  (`effects.ts fireDropped`); `allyDrops` / `enemyDrops` triggers answer it by the subject's side RELATIVE TO THE OWNER
   *  (`dropEventAnswers`), and a `creatureDrops` trigger by `who` ('ally' | 'enemy' | 'any' — never the owner itself). */
  | 'creatureDrops'
  | 'entersAura' | 'entersZone' | 'crit' | 'enemyMissesMe' | 'enemyShiftsFrom' | 'targetedByRanged'
  | 'allyUsesPower' | 'enemyMovesWithinAura' | 'selfKills' | 'enemyStandsAdjacent' | 'afterAttack' | 'startOfEncounter'
  /** Schema 61: the owner moved THROUGH an enemy's square (`passThroughEnemies`); `other` is that enemy. */
  | 'movedThroughEnemy'
  /** Session E: an enemy attack misses an ally of the owner; an ally of the owner bloodies an enemy;
   *  a creature completes a move (subject = the mover); a door opens (subject = the opener). 0.8.317 (round 2):
   *  `moved` is ANY finished movement — its own walk, run, shift or teleport, a move a power made, a push, pull,
   *  slide or drag — with the kind on the payload (`moveMode`, `movedBy`, `forced`; `effects.ts fireMoved`). */
  | 'allyMissed' | 'allyBloodiesEnemy' | 'moved' | 'doorOpened'
  /** A save-ends effect lands on the subject ("when subjected to an effect a save can end"). */
  | 'saveEndsApplied'
  /** Update 1 (S1): the owner has rolled an attack die and not yet learned the outcome (subject = the attacker,
   *  other = the target). Fired in the interrupt phase at stage one of the roll reveal, only when the roll as it
   *  stands would miss; rerolls and "+N after the roll" answer it (Elven Accuracy, "you make an attack roll and
   *  dislike the result"). */
  | 'madeAttackRoll'
  /** Update 1 (S2b), the feature trigger vocabulary:
   *  `spendActionPoint`  the subject spends an action point (the paragon-path Action feature family; `who` scopes
   *                      it to the owner, an ally or an enemy). Fired from the SpendActionPoint command.
   *  `usedPower`         the subject uses a power (filter by name, keyword, usage, class, kind, basic); fired beside
   *                      `allyUsesPower` when the use begins, before its attack rolls.
   *  `usedSecondWind`    the subject uses second wind.
   *  `saveSucceeded` / `saveFailed`  the subject rolled a saving throw (payload: the effect, its condition, who
   *                      caused it; `deathSave` when it was a death saving throw).
   *  `conditionApplied`  a condition lands on the subject (filter.condition names which).
   *  `forcedMoved`       the subject was pushed, pulled or slid.
   *  `allyHits` / `allyMisses`  an ally of the owner hits / misses with its own attack (subject = the ally,
   *                      other = its target) — distinct from `hit` with who 'ally' (an ally hitting the OWNER).
   *  `bloodiesEnemy`     the subject bloodies an enemy (the self counterpart of `allyBloodiesEnemy`).
   *  `charged`           the subject completed a charge (fired after the charge attack resolves). */
  | 'spendActionPoint' | 'usedPower' | 'usedSecondWind' | 'saveSucceeded' | 'saveFailed' | 'conditionApplied'
  /** 0.8.351 (O-REROLL-B): a skill check with a known DC failed (subject = the roller; `filter.skill`) — answered at once
   *  by the brain's rule (`engine/checkReroll.ts`). */
  | 'skillCheckFailed'
  /** 0.8.353 (O-REROLL-D — Imminent Luck: "You use a power that gives you a reroll, and the reroll is lower than the
   *  original roll"): the owner's own attack reroll came in lower than the die it replaced (`engine/rerollRidersD.ts`). */
  | 'rerollLower'
  | 'forcedMoved' | 'allyHits' | 'allyMisses' | 'bloodiesEnemy' | 'charged'
  /** Update 1 (S6, condition.markMulti): the subject MARKS an enemy ("whenever you mark an enemy", "when you mark
   *  an enemy" — Deneith Mark, Ring of Uncanny Judgment); subject = the marker, other = the creature marked.
   *  Fired from `applyMark`. */
  | 'markedEnemy'
  /** Update 1 (S8b, heal.special): the subject SPENDS a healing surge — by second wind, a healing power, a potion
   *  ("When you spend a healing surge, each ally adjacent to you regains hit points equal to your Intelligence
   *  modifier" — Shepherd's Guard; "Whenever you spend a healing surge, …" — Undying Wind, 16 features and feats).
   *  Fired from `heal` after the surge is deducted, beside `usedSecondWind` when second wind was the cause;
   *  `who` scopes it (an ally within 5 squares of you spends a healing surge). */
  | 'spentHealingSurge'
  /** Update 1 (SC2, schema 17): the subject used an attack power and MISSED EVERY TARGET it rolled against (fired once
   *  per use after the last target resolves; `who` scopes it; filter by keyword, powerClass, usage) — Battlerager
   *  Vigor's "If you use an invigorating fighter attack power and miss every target with it". */
  | 'missedAll'
  /** 0.8.307 (a user's War Hyena): an enemy of the owner made an attack that did
   *  NOT include the owner among its targets — "An enemy adjacent to the hyena makes an attack that doesn't
   *  include it as a target" (Savage Response), "If your marked target makes an attack that does not include
   *  you as a target" (the Aegis / Divine Challenge family, whose `markedEnemyAttacksOther` is this event with
   *  the mark). Subject = the attacker, other = its first target, `targetIds` = the whole target list. Fired
   *  ONCE per use, after every target of the attack has resolved (RC p.195: an immediate reaction waits for its
   *  trigger to finish), not once per target. `who` scopes the attacker's side; the printed adjacency/range
   *  ride the filter and measure to the attacker. */
  | 'enemyAttacksOther'
  /** 0.8.317 (round 2): a creature other than the owner MADE AN ATTACK — the whole attack, whoever it targeted:
   *  "An enemy within 5 squares of you makes an attack" (Chastisement), "An enemy within 5 squares of you attacks
   *  one or more of your allies" (Call for Vigilance — `filter.targetsIncludeAlly`). Fired ONCE per use after
   *  every target has resolved, like `enemyAttacksOther` (subject = the attacker, `targetIds` = the whole list);
   *  these had read as `attacked`, which fires per swing and only when the OWNER is one of the targets. An
   *  immediate INTERRUPT on either event answers once BEFORE the first roll instead (Calm Before the Storm,
   *  Demand Respect) — the tail is the reaction phase, where an interrupt cannot be taken. */
  | 'attackMade'
  /** 0.8.318 (tracker Oewa6G0T6FF1iWSvIv3J — Combat Agility): an enemy takes an action that provokes an
   *  opportunity attack FROM THE OWNER ("An enemy adjacent to you takes an action that provokes an opportunity
   *  attack", "An enemy provokes an opportunity attack from you"). Never fired through `fireTriggers`: an
   *  opportunity-action card with this trigger is offered in the owner's opportunity-attack window beside the attack
   *  (`provokeResponses`), and either spends the one opportunity action. Subject = the provoking enemy. */
  | 'enemyProvokes'
  /** 0.8.318 (tracker husVt8HhM8opz9xFBh6W — Clever Control): the subject's use HIT EXACTLY ONE of the
   *  creatures it targeted — "Whenever you target two or more creatures with a close or area attack power and you hit
   *  only one of those creatures" (Clever Control; "two or more" is `filter.minTargets`), "When you use a sorcerer
   *  at-will attack power and hit only one enemy" (Rising Spellfury). Known only once every target has resolved, so it
   *  fires ONCE per use at the tail, like `missedAll`: subject = the attacker, other = the one creature hit,
   *  `targetIds` = the use's whole target list. These heads had read as `hit` and fired on every hit. */
  | 'hitOnlyOne';

export interface TriggerDef {
  when: TriggerWhen;
  /** 0.8.322 (dY7uG1aNHLyMBaR74cBT — Shield Edge Block): a second event the same trigger answers. An
   *  immediate interrupt on "an enemy hits OR MISSES you" answers the hit stage as `when: 'hit'` (where its penalty
   *  can still re-judge the roll) and the miss as `enemyMissesMe`; `matches()` accepts either, and the cost is paid
   *  on the miss's own phase since nothing is left to interrupt there. */
  alsoWhen?: TriggerWhen;
  /** 0.8.330 (lane pn-wrong-auto-3 — Kinetic Shield, Parry and Riposte, Disruptive Strike …): more HEADS the same card
   *  answers, each with its own event, side and filter — "an enemy hits YOU OR AN ALLY" is the user's own event
   *  (`when`/`who`/`filter`) and the ally's (`allyHit`, the ally's position on its own filter). One card, one use, one
   *  budget: the budget words of `filter` hold across every head (`oncePerRound` …). The engine tries `when` first, then
   *  each head in turn (`triggerHeads`). The user's half alone used to answer, silently. */
  also?: Array<{ when: TriggerWhen; alsoWhen?: TriggerWhen; who?: TriggerDef['who']; filter?: TriggerDef['filter'];
    /** 0.8.353 (O-REROLL-C — "Reroll one attack roll or damage roll made with this weapon", Dawn Hunter Training's
     *  elven accuracy on a damage roll): what THIS head does, when it differs from the card's own answer. */
    then?: TriggerDef['then'] }>;
  /** 0.8.311 (oXsGoFyIZ4aINmzK57np — Centered Flurry of Blows): a no-action trigger the SEAT is asked
   *  about before it fires, so a once-per-round rider can be held for a later hit this turn. `offerDefault`
   *  is what a lapsed window does (`use` fires it); `offerRequires` skips the window when nothing could answer
   *  it (no adjacent enemy for a melee-1 flurry). Automatic seats and brains fire it as before. */
  offer?: boolean;
  offerDefault?: 'use' | 'decline';
  offerRequires?: 'adjacentEnemy';
  offerDeclineLabel?: string;
  /** Which combatant relative to the owner the trigger concerns. */
  who?: 'self' | 'ally' | 'enemy' | 'marked' | 'any';
  /** Extra conditions on the trigger. */
  filter?: {
    /** Explicit event phase for automatic riders that must follow a resolved hit. */
    phase?: 'interrupt' | 'reaction';
    attackKind?: AttackKind[];
    damageType?: string[];
    /** 0.8.351 (O-LEADERS, Elemental Breach: "whenever you take damage of the type you chose"): the event's damage types
     *  include the type the owner chose for this feature (`Combatant.featureChoices[key]`). */
    damageTypeChoice?: string;
    range?: number;
    /** 0.8.314 (Guardian's Counter): WHICH creature `range` is measured to on an ally-hit or
     *  ally-attacked trigger. Two cards share `when: 'allyHit'` and print opposite nouns — Aegis of
     *  Shielding's 10 squares are to the MARKED ENEMY (RAW, and a pinned regression), while Guardian's
     *  Counter's "an ally WITHIN 2 SQUARES OF YOU is hit" is about the ally. Absent = the attacker, which is
     *  what every trigger measured before this flag existed; `'ally'` is set by the reader when the printed
     *  range sits on the ally's own noun phrase. Adjacency is never affected: "an ADJACENT ENEMY marked by
     *  you deals damage to your ally" (Mind Spike) stays on the attacker.
     *  0.8.351 (T-WARLORD-B, Fearless Rescue: "An ENEMY WITHIN 5 SQUARES OF YOU reduces an ally to 0 hit points or
     *  fewer"): `'cause'` — on a drop event the range AND the adjacency are measured to the creature that caused the drop
     *  (the payload's counterpart), not to the creature that dropped; with no cause recorded the head does not answer. */
    /** 0.8.351 (O-LEADERS, Battle Chant): `'target'` — on an ally's own hit (`allyHits`) the range and adjacency are measured
     *  to the creature the ally hit (the payload's counterpart). */
    rangeTo?: 'ally' | 'cause' | 'target';
    /** 0.8.353 (O-FLIGHT-C — Orb of Indisputable Gravity: "any attack that hits a flying creature within 10 squares of you"):
     *  the ANY-ATTACK moment — on a `hit` event the owner need not be the attacker or the target; any creature's hit on any
     *  creature answers (the range / `otherIs` filters measure to the creature hit, `rangeTo: 'target'`), and the response's
     *  target is the creature hit. */
    anyAttack?: boolean;
    /** 0.8.351 (T-WARLORD-B): the creature that caused the event (the payload's counterpart — on a drop, the creature
     *  whose damage dropped it) must be an ENEMY of the owner: "An ENEMY … reduces an ally to 0 hit points". */
    causeIsEnemy?: boolean;
    /** 0.8.351 (O-LEADERS, Battle Rapture: "when ANY ALLY deals damage … to your oath of enmity target"): the cause is a
     *  creature on the owner's side other than the owner. */
    causeIsAlly?: boolean;
    /** 0.8.351 (Battle Rapture: "(not ongoing damage)"): the damage is not an ongoing tick (`TriggerPayload.ongoing`). */
    notOngoing?: boolean;
    /** 0.8.353 (O-LEADERS2 — Holy Ardor: "Whenever the target takes this ongoing damage"): the damage IS an ongoing tick. */
    ongoingOnly?: boolean;
    /** 0.8.353 (O-LEADERS2 — Lucky Start: "If your initiative is the highest of any combatant's at the start of an encounter"). */
    initiativeHighest?: boolean;
    /** 0.8.353 (O-LEADERS2 — Helm of Able Defense: "until you take damage for the first time AFTER THE END OF YOUR FIRST TURN"):
     *  the owner's first turn of the fight is over (`engine/leaderUses1106.ts pastOwnFirstTurn`). */
    afterOwnFirstTurn?: boolean;
    /** 0.8.353 (O-LEADERS2 — Implacable Mettle: "If the target of divine mettle fails the granted saving throw"): a `saveFailed`
     *  event the OWNER's named power granted (subject = the owner, other = the saver; `TriggerPayload.grantedSaveOf`). */
    grantedSaveOf?: string[];
    /** 0.8.330 (Adept's Insight): "You or an ally in the burst makes an attack roll" — the roll answered is the owner's
     *  OR an ally's (`madeAttackRoll`); `range` measures to the ally and never limits the owner's own roll. */
    rollBy?: 'selfOrAlly' | 'ally' | 'anyone';
    /** 0.8.353 (O-REROLL-C — Brutal Tactics: "the ally with whom you flank the enemy … against the flanked enemy"): the
     *  hitting ally flanks its target WITH the owner (the owner adjacent to the target, opposite the ally). */
    flanksWithOwner?: boolean;
    /** 0.8.349 (D-ITEMS — Ring of the Radiant Storm: "If you've reached at least one milestone today, a daily lightning or
     *  radiant power can trigger this power instead"): a DAILY use answers `usage` only after a milestone today. */
    dailyNeedsMilestone?: boolean;
    adjacent?: boolean;
    onlyIfMarkedByMe?: boolean;
    onlyIfNotIncludingMe?: boolean;
    /** Once per turn in the owner-turn window: the receipt clears at the start of the OWNER's turn (Hunter's Quarry
     *  and the features that read "once per turn" that way). */
    oncePerTurn?: boolean;
    /** 0.8.317 (E1 fix round): once in any one TURN — "the first time … during a turn", "… each turn", "… on each of
     *  its turns" (RC: every creature's turn is a turn). The receipt clears at the start of every turn. */
    oncePerAnyTurn?: boolean;
    oncePerRound?: boolean;
    oncePerEncounter?: boolean;
    /** 0.8.330 (Power Strike + "Improved Power Strike": "You gain one more use of power strike per encounter"): the
     *  trigger answers at most this many times an encounter (`oncePerEncounter` is 1). */
    usesPerEncounter?: number;
    /** 0.8.325 (the 0.8.318 owed item, Firewind Blade): once per ATTACK — "Whenever you hit ONE OR MORE targets with a
     *  fire power …, one enemy adjacent to you takes fire damage" answers the use, not each creature it hits. The
     *  receipt is the trigger's key with the attack's id, kept with the owner's turn receipts. */
    oncePerAttack?: boolean;
    /** 0.8.293 (Embers of Life): at the defender's hit window, only when the rolled damage would take the owner
     *  to 0 hit points or fewer (temporary hit points counted; resistance not yet known). */
    wouldDrop?: boolean;
    /** Update 1 (SC1, schema 16): on a multi-target attack the trigger concerns the attack's FIRST target only —
     *  Combat Challenge's mark lands on one target of an attack (PHB: "you can choose to mark that target"; the
     *  seat chooses by which enemy it picks first). */
    primaryTargetOnly?: boolean;
    /** Update 1 (SC2, schema 17): the triggering attack must include an ALLY of the owner among its targets (not the
     *  owner itself) — Divine Challenge's punishment is for "an attack power that targets any of your allies"; an
     *  attack at an object or at nobody of the paladin's side is not punished. */
    targetsIncludeAlly?: boolean;
    /** 0.8.318 (Clever Control): the triggering use targeted at least this many creatures ("Whenever you target two or
     *  more creatures …"), read off the payload's `targetIds`. */
    minTargets?: number;
    whileBloodied?: boolean;
    /** 0.8.339 (Unseen Shot: "You miss with a ranged attack WHILE HIDDEN"): the owner is hidden from at least one enemy as
     *  the event fires (`status.hidden` or a `hidden` condition). */
    whileHidden?: boolean;
    /** 0.8.353 (O-ITEMS2 — Ghost Dance Weapon: "Whenever you make an attack with this weapon WHILE YOU HAVE TOTAL
     *  CONCEALMENT"): the owner has total concealment from the attack's target as the event fires — hidden or invisible
     *  to it, in squares totally obscured to it, or in darkness it has no darkvision for (engine/itemAim1106
     *  `ownerTotallyConcealedFrom`). */
    whileTotallyConcealed?: boolean;
    /** 0.8.335 (Pouncing Form): the owner is NOT in beast form as the event fires — on a `usedPower` for Wild Shape, the
     *  use that enters beast form rather than the one that leaves it (`conditions.ts inBeastForm`). */
    whileNotInBeastForm?: boolean;
    /** 0.8.351 (O-GRAMMAR-C item 6, Summon Thought Servant: "a DYING ally adjacent to the servant starts its turn"): the
     *  event's subject is dying (`status.dying`). */
    subjectDying?: boolean;
    /** 0.8.351 (O-GRAMMAR-C item 3, Creation Secret): the power used is a magic item's (`PowerDef.fromItem`). */
    itemPower?: boolean;
    /** The triggering attack must be melee/ranged/etc. against me. */
    usage?: Array<'atWill' | 'encounter' | 'daily'>;
    /** Weapon-keyword attack only (Sneak Attack, Power Strike). */
    weaponOnly?: boolean;
    /** Attack must have combat advantage (Sneak Attack). */
    requiresCA?: boolean;
    /** Allowed weapon groups. When weaponName is also present, either filter can match. */
    weaponGroups?: string[];
    /** Allowed weapons by exact lowercase name. When weaponGroups is also present, either filter can match.
     *  Update 1 (S4, item.consumableUsage) uses this alone for the weapon an oil, poison, or whetstone was applied to.
     *  0.8.330 (lane pn-wrong-auto-3): an item trigger's "with this weapon" names its own item here — matched against the
     *  wielded weapon's name or the enchantment it carries (`WeaponInfo.enchantmentName`), "+N" left off. */
    weaponName?: string[];
    /** 0.8.351 (B-HYB2 — Attack Finesse: "a weapon attack using a one-handed weapon, a garrote, a blowgun, or a
     *  shortbow"): the swung weapon is not a two-handed weapon (`WeaponInfo.twoHanded` false; a versatile weapon is a
     *  one-handed weapon in either grip). Joins `weaponGroups` / `weaponName` as one more alternative: any one of them
     *  matching passes. */
    weaponOneHanded?: boolean;
    /** Appendix D #12: the marked counterpart's mark must carry this feature (Divine Challenge vs Sanction). */
    markFeature?: string;
    /** Appendix D #13: the triggering attack must be a melee/ranged BASIC attack. */
    basic?: 'melee' | 'ranged' | 'any';
    /** 0.8.342 (Unbalancing Attack: "you knock the target prone on a hit" with the opportunity attack): the triggering
     *  attack must be an opportunity attack (`TriggerPayload.opportunity`). */
    opportunity?: boolean;
    /** 0.8.358 (Track G, G-j — Burning Opportunism: "an attack because of the Combat Challenge class feature or an
     *  opportunity attack"; Move the Battle; Allied Opportunity): the triggering attack was made because of one of
     *  these — a feature key (`TriggerPayload.viaFeature`) or 'opportunity'. */
    attackVia?: string[];
    /** 0.8.358 (Track G, G-j — `grantsAttack`): the granted attack is made against a creature adjacent to the OWNER
     *  (Lend Strength: "against an enemy that is adjacent to you"). An attack whose target is not known when it is
     *  granted (the swinger's own aim) does not answer. */
    grantTargetAdjacent?: boolean;
    /** 0.8.358 (Track G, G-j — Call to Glory): on an ally's own attack event (`allyHits`), the attack is one this
     *  OWNER's power granted the ally (`TriggerPayload.grantedBy`) — with a power of one of these classes (`grantClass`). */
    grantedByOwner?: boolean;
    grantClass?: string[];
    /** Appendix D #15: the triggering attack must have hit (Aegis of Assault/Ensnarement). */
    onlyOnHit?: boolean;
    /** 0.8.351 (O-REROLL-A — Serpent's Resilience: "Any creature that scores a critical hit against you …"): the triggering
     *  hit is a critical hit (`TriggerPayload.crit`; the hit stage's interrupt pass carries it). */
    critOnly?: boolean;
    /** 0.8.301 (schema 68): "during your turn" / "on your turn" — the event must happen on the OWNER's turn
     *  (or on the turn an owned creature shares with it). An opportunity attack on an enemy's turn, a readied
     *  action, an immediate reaction: none of them is the owner's turn. Twenty-four printed triggers carry the
     *  phrase (the five Flurry of Blows cards, Dual Weapon Attack, Spiral Dance Assault, the bladesinger's
     *  bladespells, the swordmage's Dimensional Cleave line); the grammar had read past it. */
    ownTurn?: boolean;
    /** Appendix D #18: the subject ended at least N squares from where it started its turn (Shadow Walk). */
    movedAtLeast?: number;
    /** The triggering power belongs to one of these classes, lowercase (Rampage: "a barbarian attack power"). */
    powerClass?: string[];
    /** Only this power's own attacks trigger it (a crit/on-kill rider printed on one power). */
    powerId?: PowerId;
    /** 0.8.318 (monster heads): only these of the owner's own powers — "the sentinel hits with claw or flashing talons",
     *  "the arcanian hits with an implement attack". The monster compiler resolves what the head names against its stat
     *  block; a stage of one of them (`<id>-…`) counts as the power. */
    powerIds?: PowerId[];
    /** S2b: the triggering power's name, lowercase ("when you use the healing word power"); a prefix matches
     *  ("channel divinity" matches "Channel Divinity: Divine Fortune"). */
    powerName?: string[];
    /** S2b: the triggering power carries one of these keywords ("when you use a power that has the fire keyword"). */
    keyword?: string[];
    /** 0.8.318 (round 4): the triggering power carries EVERY one of these keywords — "an arcane fire power", "a primal
     *  implement power" (side by side, not "or"). */
    keywordAll?: string[];
    /** 0.8.331 (Holy Symbol Expertise: "an implement attack using a holy symbol"): the owner's implement (or a wielded
     *  weapon it attacks through) is of one of these types. */
    implementType?: string[];
    /** 0.8.331 (owed: "when you spend an action point TO MAKE AN ATTACK / TO USE A POWER"): what the point bought. A
     *  `spendActionPoint` trigger with this answers when the action the point granted is USED for an attack (or a power),
     *  with that use's facts on the payload; one without it answers the spend itself ("to take an extra action"). */
    apSpentOn?: 'attack' | 'power';
    /** 0.8.331: the event's attack is the one the owner's action point bought (`CombatantHistory.apAttackId`) — "when you
     *  spend an action point to make an attack and the attack hits". */
    apAttack?: boolean;
    /** 0.8.351 (O-REROLL-B): the skill(s) of a `skillCheckFailed` head (lowercase; absent = any skill). */
    skill?: string[];
    /** 0.8.353 (O-REROLL-D — Problem Solver, Crucial Advice: "a check with a skill in which you're trained"): the failed
     *  check's skill is one the trigger's OWNER is trained in (`trainedSkills`). */
    skillTrainedByOwner?: boolean;
    /** 0.8.353 (O-REROLL-D — Thymaran Engineer "a skill check made as a countermeasure to a trap", Sambrese Rake "Bluff
     *  checks made to gain combat advantage", Ribbon of Limitless Questions "during a skill challenge"): what the failed
     *  check was FOR — the purpose the engine rolls it with ('disarm', 'feint', 'challenge', 'hide', 'escape' …). */
    checkPurpose?: string[];
    /** 0.8.353 (O-REROLL-D — Luck of the Genies "roll a natural 1", Skaivani's Anklets "roll 5 or lower"): the d20 of the
     *  failed check, the failed save or the missed attack roll showed this number or lower. */
    naturalAtMost?: number;
    /** Update 2 (Track G, G1 — "if you roll a natural 20 on an attack roll", "whenever you roll a natural 19 or 20 for an
     *  attack roll using a weapon"): the attack roll's d20 showed this number or higher. Judged on the owner's own
     *  attack events (`afterAttack`, `hit`, `crit`, `missed`), which carry the die (`rollNatural`). */
    naturalAtLeast?: number;
    /** Update 2 (Track G, G1 — "when you pull, push, or slide an enemy with an attack"): the forced movement was one of
     *  these kinds (a `forcedMoved` event carries its kind). */
    forcedKind?: ForcedMoveKind[];
    /** Update 2 (Track G, G-e — "when your FIRST attack roll with an attack power is a natural 20", "if you roll an 18 or
     *  higher on the d20 when making the FIRST attack roll for an encounter or daily attack power"): the roll is the first
     *  attack roll of the power's use (`afterAttack` says so; an event that does not fails). */
    firstRoll?: boolean;
    /** Update 2 (Track G, G-b — "when you deal sneak attack damage", "whenever you deal warlock's curse damage to a target
     *  with a warlock daily attack power"): which striker feature's extra damage the `strikerDamage` event is about. */
    strikerFeature?: StrikerFeature[];
    /** 0.8.353 (O-REROLL-D — Silent Shadows: "you are within 5 squares of an ally that also has this feat"): an ally within
     *  `within` squares of the owner carries the passive flag `feature`. */
    allyWithFeature?: { feature: string; within: number };
    /** 0.8.351 (O-REROLL-B — Kulkor Persistence: "and that attack misses every target, you can reroll one attack roll"): the
     *  roll is the attack's LAST and nothing in the attack has hit (judged at the last roll's stage one). */
    missesEveryTarget?: boolean;
    /** 0.8.351 (Kulkor Persistence: "an axe, a hammer, or a mace that has the versatile property"): the swung weapon has one
     *  of these properties (lowercase). */
    weaponProperty?: string[];
    /** 0.8.351 (Mark of Six Fingers' ally head: "an enemy within 10 squares of you that you can see"): the owner sees the
     *  event's counterpart (the attacker of an `allyHit`). */
    seesCounterpart?: boolean;
    /** 0.8.351 (Elven Beast Mastery: "You can use your elven accuracy racial power to reroll an attack roll you made or one
     *  your beast companion made"): the owner's own roll or its companion's. */
    rollByCompanion?: boolean;
    /** 0.8.318 (round 4): the event's subject is the owner's own companion — "your beast companion is hit by an attack"
     *  (Defensive Posture: `allyHit`). */
    subjectCompanion?: boolean;
    /** S2b: the condition that landed (`conditionApplied`) or the effect saved against (`saveSucceeded` / `saveFailed`). */
    condition?: ConditionKind[];
    /** S2b: the save was a death saving throw. */
    deathSave?: boolean;
    /** S2b: the effect saved against was caused by the owner ("an effect caused by one of your powers"). */
    causedByMe?: boolean;
    /** S2b: the completed move used one of these modes ("whenever you shift", "when you run"). */
    moveMode?: Array<'walk' | 'shift' | 'run' | 'teleport' | 'charge'>;
    /** 0.8.317 (Go with the Flow, "moves willingly"): only the mover's OWN movement — a walk, shift, run or its own
     *  teleport — never one another creature's power put it through (`moved` with `movedBy`), and (round 2) never
     *  forced movement (`moved` with `forced`: a push, pull, slide or drag, whoever or whatever caused it). */
    willingOnly?: boolean;
    /** 0.8.317 (round 2): the move was made by the OWNER's power ("You teleport an enemy to a square adjacent to you"
     *  — Dimensional Cleave): `moved` with `movedBy` equal to the owner. */
    movedByMe?: boolean;
    /** 0.8.317 (round 2, review): "you move USING A MOVE ACTION" (Move as One) — the mover's own move, taken with a move
     *  action: the Move command (not a charge's move), or a power of the mover's own whose action is a move. */
    moveAction?: boolean;
    /** 0.8.317 (round 2, review): "You teleport an enemy TO A SQUARE ADJACENT TO YOU" — adjacent where the move ENDED.
     *  A plain `adjacent` on a `moved` / `forcedMoved` head ("an enemy adjacent to you moves", "an enemy adjacent to
     *  you forces you to move") is judged where the move BEGAN. */
    endAdjacent?: boolean;
    /** 0.8.317 (round 2, review): "within its reach" / "within your reach" — within the owner's own reach. */
    withinOwnerReach?: boolean;
    /** 0.8.330 (Booming Blade, Free the Storm Within): "IS ADJACENT TO YOU AT THE START OF ITS (NEXT) TURN and moves away"
     *  — the subject stood adjacent to the owner where its current turn began (`history.turnStartPos`); and "… MOVES
     *  AWAY" — the move ends with the subject no longer adjacent to the owner (the other side of `endAdjacent`). */
    startedTurnAdjacent?: boolean;
    endNotAdjacent?: boolean;
    /** 0.8.351 (O-CONJ-C): the step the subject takes goes 'farther' from the owner / to a square 'notAdjacent' to it
     *  ("moves away from it"; "moves … to a square that is not adjacent to the dreadmount") — engine/moveHeadFilters.ts. */
    stepAway?: 'farther' | 'notAdjacent';
    /** 0.8.351 (O-CONJ-C): "enters a square within N squares of" — `enemyMovesAdjacent` judged within N, not adjacent. */
    enterWithin?: number;
    /** 0.8.351 (O-CONJ-C — Id Fiend, Hippogriff Dreadmount): "moves without teleporting" — any move but a teleport (a walked
     *  step's pass carries no mode; a teleport's arrival says 'teleport'). */
    notTeleport?: boolean;
    /** 0.8.351 (O-CONJ-C): the subject is flanked by the owner and one of its allies ("an enemy flanked by the sahuagin"). */
    flankedByOwner?: boolean;
    /** 0.8.351 (O-CONJ-C): a teleport's DEPARTURE out of or toward a square adjacent to the owner ("teleports into or out of
     *  a square adjacent to the rust monster nightmare") — answered before the creature leaves; nothing else answers it. */
    teleportDeparture?: 'adjacentFromOrTo';
    /** 0.8.351 (O-CONJ-C — Engaging Pursuit): the subject started its turn adjacent to the owner's spirit companion and is
     *  no longer adjacent to it. */
    companionLeft?: boolean;
    /** 0.8.351 (O-CONJ-C — Warden's Refusal): "ends its movement within N squares of you" — where it stands as the event fires. */
    endWithin?: number;
    /** 0.8.351 (O-CONJ-C — Warden's Refusal): "is flanking your ally" — the subject flanks one of the owner's allies. */
    flankingOwnersAlly?: boolean;
    /** 0.8.353 (O-MOVE-HEADS — the flank heads: "An enemy moves to a square where it flanks the kirre", Cutwing Step, Tail
     *  Strike, Quick Kick …): the subject, where it landed, flanks the owner with one of its own allies
     *  (engine/moveHeadFilters1106.ts). */
    flanksOwner?: boolean;
    /** 0.8.353: "leaves a square within N squares of" / "an enemy within N squares of X shifts" — the square left (`fromPos`)
     *  within N of the owner, in place of adjacent (`enemyLeavesAdjacent`, `enemyShiftsFrom`). */
    leaveWithin?: number;
    /** 0.8.353 (Nightmare Beast Spawn: "enters a square within the spawn's reach"): the landing within the owner's reach. */
    enterWithinReach?: boolean;
    /** 0.8.353 (Ruin Scarab Dreadnought: "moves more than 2 squares away from the scarab"): the move ENDS more than N squares
     *  from the owner. */
    endBeyond?: number;
    /** 0.8.353 (Pennel: "… or enters a square adjacent to telicanthus"): the subject lands adjacent to an ally of the owner
     *  whose name holds this (lowercase). */
    nearNamedAlly?: string;
    /** 0.8.353 (Mahin'drazal Guard: "an attack power that does not include A MAHIN'DRAZAL GUARD as a target"): none of the
     *  attack's targets is a creature whose name holds this (lowercase). */
    notIncludingNamed?: string;
    /** 0.8.353 (Cyan Bloodbane: "when an adjacent enemy does not move on its turn"): the subject moved no square this turn
     *  (`endOfTurn`). */
    noMoveThisTurn?: boolean;
    /** 0.8.353 (Fist of the Stone Tyrant: "leaves the rotting earth aura"): the step goes from inside the owner's aura of
     *  this radius to outside it. */
    leavesAura?: number;
    /** 0.8.353 (Orc Sergeant: "when ORC ally within 5 squares is forcibly moved"): the subject's name or keywords hold this
     *  (lowercase). */
    subjectNamed?: string;
    /** 0.8.353 (item 2 — a shift is a move): "moves without shifting", "leaves … without shifting" — the head never answers a
     *  shift step (`TriggerPayload.shiftStep`). */
    notShift?: boolean;
    /** 0.8.353 (Grayspawn Fleshtearer: "an adjacent MARKED enemy shifts" — the statblock marks nobody): the subject is marked
     *  by any creature. */
    subjectMarked?: boolean;
    /** 0.8.317 (round 2, review): "an enemy … that you can see" — the owner can see the subject (it can see at all,
     *  the subject is not hidden or invisible, and there is a line of sight between them). */
    seesSubject?: boolean;
    /** 0.8.331 review (fix-grammar-1003 #8 — Tactical Assault, Inspired Tactics: "an ally WHO CAN SEE YOU spends an action
     *  point"): the subject can see the owner — the mirror of `seesSubject`. */
    subjectSeesOwner?: boolean;
    /** 0.8.331: "… DIES" — a drop event answered only when the creature died (a hero falling dying has not). */
    died?: boolean;
    /** 0.8.348 (D-GRAMMAR item 4 — Cloud Sight, Shadow Warp, Hidden Lore: "You reduce a CREATURE to 0 hit points"): a
     *  `selfKills` head that answers the kill of a creature on the killer's own side too. Absent: an enemy's only (the
     *  printed "an enemy", "a foe", "your quarry", and every head read before this). */
    killAnySide?: boolean;
    /** 0.8.317 (round 2, review): "You move OUT OF a square occupied by an enemy" (Tumbling Trample) — the
     *  `movedThroughEnemy` of the step that LEAVES the enemy's square (the crossing's own event is the step in). */
    outOfEnemySquare?: boolean;
    /** 0.8.317 (round 2, review): "AN ENEMY pushes you", "an enemy's attack slides you", "an enemy adjacent to you forces
     *  you to move" — the event's counterpart (the creature that moved the owner) is an enemy of the owner. */
    byEnemy?: boolean;
    /** S2b: the counterpart carries the owner's designation ("when you reduce your quarry to 0 hit points"). */
    designated?: 'quarry' | 'curse' | 'oath' | 'shroud';
    /** S7 (summon.spiritCompanion): the adjacency the trigger names is to the owner's COMPANION, not the owner —
     *  "An enemy leaves a square adjacent to your spirit companion without shifting" (Spirit's Shield), "when an
     *  enemy starts its turn adjacent to your spirit companion". */
    adjacentToCompanion?: boolean;
    /** Update 1 (S6, the condition-carried triggers S5 left): the trigger fires only for ONE creature's event —
     *  "If the target moves on its next turn, it takes 5 damage" (Harrier's Ploy), "the first time the target moves"
     *  (Daunting Blasphemy). The grammar writes `onlySubject: 'target'`; the `grantTrigger` handler resolves it to
     *  `subjectId` (the power's target) when the trigger is granted. 0.8.318 (owed round, Harmonious Thunder):
     *  `'eitherTarget'` — either of the use's TWO targets ("the first time either one of the targets takes damage"); the
     *  handler grants one trigger per target, each with the OTHER as its `bodyTargetId` (`bodyTarget: 'otherTarget'`),
     *  sharing one receipt key, on a `while 'standing'` clock of the pair. With fewer than two targets nothing is granted. */
    onlySubject?: 'target' | 'eitherTarget' | 'attackBeneficiary';
    /** 0.8.342 (Cruel Cut Style's Furious Smash: "If your ally hits with the attack this exploit provides"): with
     *  `onlySubject 'attackBeneficiary'`, the power whose benefit names the ally — the `grantTrigger` handler binds
     *  `subjectId` to the ally of the granter that carries the newest effect this power (lowercase name) laid this round. */
    beneficiaryOf?: string;
    subjectId?: CombatantId;
    /** 0.8.318 (owed round, Harmonious Thunder): every creature listed is still standing (not dead, not removed, above
     *  0 hit points) when the trigger would answer — the pair's "until one of the targets drops to 0 hit points". */
    standingIds?: CombatantId[];
    /** pass69 (the future-conditional subject): the trigger fires only when the event's COUNTERPART is this
     *  power's own target — "the next ally who hits IT" (Astral Seal, Recovery Strike, Rewarding Strike,
     *  Unbalancing Force, Sneak in the Attack). `allyHits` carries the ally as its subject and the creature the
     *  ally hit as `other`, so binding the subject (`onlySubject`) would name the wrong creature entirely. The
     *  grammar writes the symbolic `onlyOther`; the `grantTrigger` handler resolves it to the target's id. */
    onlyOther?: 'target';
    otherId?: CombatantId;
    /** Coverage batch 3b (retaliation heads): the creature that ACTED in the event (`eventActorId` — the attacker of an
     *  attack event, whichever side of the payload it is on) is, or is not, the granting power's target — "whenever THE
     *  TARGET hits you", "the first time an enemy OTHER THAN THE TARGET hits or misses you" (Bond of Retribution). The
     *  grammar writes the symbolic form; the `grantTrigger` handler resolves it to `actorId` / `notActorId` (with no
     *  target, `onlyActor` is reported and nothing is granted; `exceptActor` is dropped — no target to except). */
    onlyActor?: 'target';
    exceptActor?: 'target';
    actorId?: CombatantId;
    notActorId?: CombatantId;
    /** Coverage batch 3b: the attack targets one of these defenses — "an enemy hits you with an attack AGAINST YOUR WILL",
     *  "you are hit by an attack against your AC or Reflex" (the payload's `vs`). */
    vs?: DefenseKey[];
    /** Coverage batch 3 (the user's own attack heads): the event's COUNTERPART — the creature the owner's attack hit,
     *  missed, dropped or bloodied — satisfies this predicate, judged with it as the predicate's target and the owner as
     *  the actor: "when you hit a BLOODIED enemy" (`target.isBloodied`), "an UNDEAD creature" (`target.creatureType`), "a
     *  PRONE enemy" (`target.has`), "a creature that HAS NOT YET ACTED" (`target.hasNotActed`). A hit's counterpart is
     *  judged as it stood before the hit's damage (`TriggerPayload.otherHpBefore`). A predicate that does not apply, or
     *  a manual one, refuses the event. Coverage batch 3b: on an event whose `other` is the owner itself (an enemy's hit,
     *  miss or attack on the owner — `hit` / `enemyMissesMe` / `afterAttack` / `crit` with who 'enemy') the counterpart
     *  is the SUBJECT, the attacker: "when a BLOODIED enemy hits you", "a creature LARGER THAN YOU misses you". */
    otherIs?: Predicate;
    /** Coverage batch 3: the OWNER satisfies this predicate when the event happens, judged with the owner as the actor and the
     *  counterpart as the target — "you hit an enemy with a melee basic attack using a one-handed weapon WHILE YOUR OTHER HAND
     *  HOLDS NO WEAPON OR SHIELD" (`self.wielding` handFree). Not applying, or manual, refuses the event. */
    ownerIs?: Predicate;
    /** Coverage batch 2 (condition.durationSpecial): the damage came FROM AN ATTACK (`takesDamage` with the attack's
     *  id on the payload) — "until it takes damage from an attack" (Frozen Shackles), "you take damage from an attack";
     *  ongoing damage, a zone's or an aura's damage is not. The trigger grammar had read past the words. */
    fromAttack?: boolean;
    /** Coverage batch 2: the event's counterpart (the attacker of `attacked`) is on the side of the clock's owner —
     *  "until you or one of your allies attacks it" (Serpentine Blade, Fast Friends). The grammar writes the symbolic
     *  `counterpartSide: 'owner'`; `expandDuration` resolves it to `counterpartSideOf` (the owner's id). */
    counterpartSide?: 'owner';
    counterpartSideOf?: CombatantId;
    /** pass69: the triggering attack must have DEALT damage — "the next ally who hits AND DAMAGES one of the
     *  targets" (Glare of Oppression, Fearsome Command, Templar's Fist, Obsidian Javelin, Dictator's Judgment,
     *  Imperious Gaze, Fettering Glare, Mantle of Might). A hit that deals none does not pay these out. */
    dealtDamage?: boolean;
    /** Update 2 (Track G, G-d): the owner's MISS dealt no damage to the creature it missed — "if you miss with a melee
     *  attack with a hammer or a mace and you wouldn't otherwise still deal damage on the miss" (Hammer Rhythm), "you miss
     *  a target and deal no damage to it". Judged on the miss's own event once its half damage, Miss line and riders
     *  have landed (`damageDealt` there is what they came to); an event that does not carry it fails. */
    noMissDamage?: boolean;
    /** Update 2 (Track G, G-f — "whenever you take 20 or more damage from a single attack", Banner of Sacrifice; "whenever
     *  a single attack deals 20 damage or more to you", Rage of Retribution): the damage the event is about came to at
     *  least this much (what the packet took, after resistances; an event that carries no amount fails). */
    damageAtLeast?: number;
    /** 0.8.317 (E1, Compelling Blade): "the first time an enemy enters a square adjacent to you ON ITS TURN" — the
     *  event must happen on the SUBJECT's own turn (the counterpart of `ownTurn`, which is the owner's).
     *  E1 fix round: judged against the creature that ACTED in the event (`eventActorId`, engine/triggers.ts) — the
     *  mover of a move it made itself (never a forced move or a move another creature's power made), the attacker of
     *  an attack event — whose turn it must be; never the owner's own turn. */
    subjectTurn?: boolean;
    /** 0.8.317 (E1): "the FIRST time …" / "the NEXT time …" on a granted trigger — once for THIS grant. The
     *  `grantTrigger` handler turns it into `oncePerEncounter` keyed on the grant, so a later use of the same card
     *  grants a fresh one instead of finding the budget spent. */
    oncePerGrant?: boolean;
    /** 0.8.331 (Inspiring Presence: "If the ally can see multiple warlord allies who have this class feature, the ally
     *  regains hit points from only one of them (the ally's choice)"): when several creatures' copies of this feature
     *  answer ONE event, only one of them does — the one whose answer heals the most (the ally's evident choice; ties
     *  go to the first owner in initiative order). Copies are the triggers with the same `feature` key (else label). */
    oneAmongOwners?: boolean;
  };
  /** 0.8.317 (E1, Compelling Blade): the body's "the target" is the GRANTING power's target, not the creature whose
   *  event fired the trigger — "the first time an enemy enters a square adjacent to you …, you can shift 1 square
   *  and then slide THE TARGET 1 square into the space you left". The grammar writes the symbolic `'powerTarget'`;
   *  the `grantTrigger` handler binds `bodyTargetId` to the power's target when it is granted, and the response runs
   *  with that creature as its target (the triggering creature stays `triggeringId`). 0.8.318 (owed round, Harmonious
   *  Thunder): `'otherTarget'` — the other of the use's two targets (bound with `filter.onlySubject: 'eitherTarget'`).
   *  0.8.330 (lane pn-wrong-auto-3 — Dancing Shadows "Target: The character who was hit", Spirit of Sacrifice, Unsullied
   *  Heart): `'struck'` — the creature the triggering attack hit, missed or attacked: the user on its own half, the ally
   *  on the ally's. Read where the trigger answers; it had aimed at the attacker. */
  bodyTarget?: 'powerTarget' | 'otherTarget' | 'struck';
  bodyTargetId?: CombatantId;
  /** What happens: a power (attack) or a list of effects. */
  then: {
    power?: PowerDef;
    /** Use one of the owner's own powers: '$mba' (melee basic), '$rba' (ranged basic), or a power name/id. */
    usePower?: string;
    effects?: Effect[];
    text?: string;
    /** Schema 61: an interrupt on the owner's OWN missed roll that adds to that roll (Heroic Effort's +4); the
     *  stage-one window reads it beside the rerolls and re-judges the same die with the bonus. */
    addToRoll?: number;
    /** 0.8.330: dice added to that roll, rolled when the trigger answers and added like `addToRoll` — a dice expression
     *  ("You add 1d6 to the triggering roll": Adept's Insight augmented, Memory of a Thousand Lifetimes, Lliira's Grace) or
     *  a best-of roll (Lucky Charm — "roll a d6 twice and add either result": `rolls` dice of `sides`, the highest added). */
    addToRollDice?: string | { sides: number; rolls: number };
    /** 0.8.340 (eJAy #1/#2 — Adept's Insight "Augment 1: You instead add 1d4+1", Defensive Armor "Augment 1: The
     *  bonus increases to +5"): the tiers a seat may pay power points for when it answers the window; each replaces the
     *  fields it names. The window lists a tier the owner can afford as its own option (`WindowOption.augment`). */
    augments?: Array<{ cost: number; addToRoll?: number; addToRollDice?: string | { sides: number; rolls: number }; effects?: Effect[];
      /** 0.8.351 (O-ITEMS — Phrenic Armor, Staff of Scourging Revelation, Bolstering Weapon: "The size of the burst increases
       *  to 2"): the tier's own burst, in place of `then.area`. */
      area?: AreaSpec }>;
    /** 0.8.351 (O-ITEMS — Phrenic Armor, Bolstering Weapon, Staff of Scourging Revelation: "Effect: Each enemy in a close
     *  burst 1 centered on you takes …"): the burst the response's `eachEnemyInArea` / `eachAllyInArea` /
     *  `eachCreatureInArea` read, centred on the owner where the trigger answers. Absent, the power's own close burst or
     *  blast (`PowerDef.area`) is used when it has one; with neither those effects reach nobody (as before). */
    area?: AreaSpec;
    /** Extra damage added to the triggering hit (Sneak Attack, Quarry, Power Strike). */
    extraDamage?: { dice?: string; perTier?: boolean; weaponDice?: number; dicePerStack?: string; flat?: number; ability?: AbilityKey; type?: string[];
      /** Assassin's Shroud on a miss: dice for (stacks − N) shrouds instead of all of them. */
      stacksMinus?: number;
      /** Flat damage per shroud on top of the dice (paragon +3, epic +6). */
      flatPerStack?: number;
      /** 0.8.342 (Cruel Cut Style's Predator's Strike: "instead of adding your Wisdom modifier to the damage roll, you can
       *  have the target take ongoing damage …"): the amount comes OFF the hit's damage roll instead of adding to it. */
      subtract?: boolean };
    /** Interrupt: reduce the triggering damage by this much (Aegis of Shielding). */
    reduceDamage?: number;
    /** Interrupt: the triggering damage is halved (S1). */
    halveDamage?: boolean;
    /** Riders that apply only when the triggering attack ends as a miss ("If the attack misses, you can shift 1") —
     *  the engine applies them after the stage-two re-judgement (S1). */
    onMiss?: Effect[];
  };
  /** Action cost of the response. 'none' = no action (always fires). */
  actionCost: 'immediateInterrupt' | 'immediateReaction' | 'opportunity' | 'free' | 'none';
  /** 0.8.330 (lane pn-wrong-auto-2 — Sacrificial Action: "Whenever you hit with a paladin or warlord power, you MAY SPEND AN
   *  ACTION POINT to allow an ally …"; Riposte Action): the response costs the owner an action point, besides its action.
   *  It is answered only when the owner could spend one now (one left, none spent this encounter, not in a surprise round,
   *  not forbidden — `SpendActionPoint`'s own rules, less its turn check: the feature names its moment); the point is spent
   *  when it fires. No extra action comes with it, so the "when you spend an action point to take an extra action"
   *  features do not answer it. */
  actionPointCost?: 1;
  /** Interrupts can cancel or modify the triggering event. */
  /** `redirect`: the attack is re-aimed at an ally adjacent to the owner (Lead from the Rear);
   *  `rerollAttack`: the attacker rerolls (Second Chance). */
  /** 0.8.314 `redirectToMe`: the OWNER becomes the target of the triggering attack, in place of the ally
   *  (Guardian's Counter). Lifted from a `becomeTarget` effect on the response's own Effect line. */
  interruptEffect?: 'cancelAttack' | 'turnHitToMiss' | 'redirect' | 'redirectToMe' | 'stopMovement' | 'rerollAttack' | 'none';
  /** 0.8.351 (O-GRAMMAR-A item 6 — Displacement: "roll a d20. On a 10 or higher, the attack misses instead"; Form of the
   *  Displacer Beast's "On a roll of 10 or higher, you take half damage"): the response happens only when `die` rolls at least
   *  `min` (rolled and logged as the trigger answers; `text` is what the row means). */
  chance?: { die: string; min: number; text: string;
    /** 0.8.351 (O-GRAMMAR-C item 3 — the Displacer Beast's Displacement: "On a 9 or lower, the displacer beast loses this trait
     *  until the start of your next turn"): a roll under `min` takes the trigger away until the start of the owner's next
     *  turn (a companion's owner — "your" is its summoner's). */
    onFail?: 'suspendUntilOwnerTurn' };
  /** 0.8.331: WHOM a `redirect` re-aims the attack at — a creature adjacent to the owner other than the attacker: `ally`
   *  (absent: an ally, Lead from the Rear's), `enemy` (an enemy of the owner), `creature` ("a creature of your choice
   *  adjacent to you": the engine picks an enemy of the owner — the pick a player makes; re-aiming at an ally is by hand). */
  redirectPick?: 'creature' | 'enemy' | 'ally';
  /** 0.8.318 (Combat Agility): "After the triggering enemy completes the action, …" — the card resolves once the
   *  action that triggered it is over (`state.pendingAfterAction`), not inside it the way an opportunity action or an
   *  interrupt otherwise would. */
  afterTriggeringAction?: boolean;
  /** Automatic for the brain and for delves; players get a decision. */
  auto?: boolean;
  label: string;
  /** Feature key this trigger implements ('combatChallenge', 'sneakAttack'…). */
  feature?: string;
  /** 0.8.351 (O-REROLL-A): the condition carrying this trigger when it is a GRANT with a spend rule (`GrantUse`) — stamped
   *  by the `grantTrigger` handler; an answer spends the grant (`engine/grantedTriggers.ts`). */
  grantId?: EffectInstanceId;
  /** 0.8.353 (O-REROLL-D — Fading Sneak: "If your fade away is not expended, you can reroll a Stealth check … Doing so
   *  expends fade away"): the answer EXPENDS the first unexpended power of these names (lowercase) and is not offered while
   *  none is left (`engine/checkWindow.ts expendsReady` / `spendExpends`). */
  expends?: string[];
}

/**
 * Update 1 (S4, resource.powerPoints): one augment tier of a psionic power. The compendium prints it as
 * extra keys beside an "Augment" field that lists the costs — "Augment": "1, 2" with "Hit (Augment 1)",
 * "Hit (Augment 2)", "Effect (Augment 2)", "Target (Augment 2)", "Attack Type (Augment 2)", "Keyword
 * (Augment 2)" (Courageous Strike). Every field present REPLACES the base power's for that use; a field
 * absent here keeps the base power's. "As above, but …" is a sentence the grammar could not reduce to a
 * replacement, so it lands in `notAutomated` and the tier keeps the base line (fail loud).
 */
export interface PowerAugment {
  /** Power points this tier costs (0 is a legal tier: an augment that costs nothing). */
  cost: number;
  area?: AreaSpec;
  targets?: TargetSpec;
  keywords?: string[];
  attack?: PowerDef['attack'];
  hit?: Effect[];
  miss?: Effect[];
  effect?: Effect[];
  /** 0.8.351 (O-CONJ-B — Void Shard's Augment 1: "when the void shard is conjured, it uses the Void Shard Attack power"):
   *  what the tier does BEFORE its attack (the conjuring the attack is then made from) — `PowerDef.before`. */
  before?: Effect[];
  /** Raw lines for display, exactly as `PowerDef.text`. */
  text?: { attack?: string; hit?: string; miss?: string; effect?: string; target?: string; range?: string };
  /** What this tier's own text could not express (fail loud, counted by the audit). */
  notAutomated?: string[];
  /** 0.8.330: the tier's own Special makes the card a stand-in for the basic attack — "When making an opportunity
   *  attack, you can use this power in place of a melee basic attack" (Twisted Eye, Ego Crush, Cage of Cowardice):
   *  the opportunity-attack window offers the card AT this tier, paid from the pool (`opportunitySubstitutes`). */
  basicSubstitute?: PowerDef['basicSubstitute'];
}

/**
 * 0.8.330 (Battlemind aspects — telemetry: Aspect of Living Stone, Elevated Harmony, Disembodiment): an augmentation
 * a card GRANTS to its owner's augmentable at-will attack powers while the stance it enters lasts — "While in this
 * aspect, you can use the following augmentation with your battlemind at-will attack powers that are augmentable.
 * This augmentation is in addition to the effects that an at-will power might have; this augmentation doesn't
 * supersede them." The compendium prints it as the daily's own "Effect (Augment 1)" key, but the daily is not
 * augmentable: it is one MORE augmentation of each such at-will. PHB3's One at a Time rule makes it an
 * alternative to the at-will's own tiers (never both), and "doesn't supersede them" makes it ADD to the at-will's
 * unaugmented lines instead of replacing them. The seat picks it with `AttackOptions.augmentFrom`; the points
 * come out of the at-will's pool like any tier (`withGrantedAugment`).
 */
export interface GrantedAugment {
  /** Power points it costs (the card's "(Augment N)" key). */
  cost: number;
  /** The granting card's name — what `AttackOptions.augmentFrom` names. */
  from: string;
  /** "your battlemind at-will attack powers": only the owner's at-wills of this class (lowercase) qualify. */
  className?: string;
  /** Added to the at-will's own Effect line. */
  effect?: Effect[];
  /** "choose a single creature hit by the at-will attack. That creature takes extra damage equal to your Wisdom
   *  modifier": added to the at-will's Hit line when the at-will targets exactly one creature once (that creature
   *  IS the one hit); on a card that can hit more than one, the pick is not made and the use says so. */
  hitOne?: Effect[];
  /** Keywords the augmentation adds ("Keyword (Augment 1): Thunder"). */
  keywords?: string[];
  /** The augmentation's printed Effect text, for display. */
  text?: string;
  /** What its text could not express (fail loud; reported on every use of it). */
  notAutomated?: string[];
}

export interface PowerDef {
  id: PowerId;
  name: string;
  action: ActionKind;
  usage: PowerUsage;
  /** 0.8.353 (B-HYB3): a vial an assassin's recipe makes (Poison Use) — one per item at a time, never drunk or given
   *  away (engine/assassinPoisons1106.ts). Set by the seat; a bought poison carries no mark. */
  assassinPoison?: boolean;
  /** 0.8.351 (O-FLIGHT-B — Buoyancy of Thought: "Trigger: You take falling damage or an attack knocks you prone. Effect: You
   *  reduce any falling damage by a number of points equal to your level, and you are not knocked prone by the triggering
   *  attack or the triggering fall"): an immediate interrupt the fall and the attack's prone answer from inside the engine
   *  (engine/flightB1105.ts) — `reduce` points off the falling damage, no prone. */
  fallGuard?: { reduce: number };
  keywords: string[];
  /** Lane E1 (UtnQLLbf — Wild Dilettante: "You can choose to treat the power you selected for your Dilettante
   *  racial trait as though it has the beast form keyword"): keywords (also in `keywords`) the card may be treated as having
   *  or not — a beast form keyword here lets the card be used in beast form and out of it. */
  optionalKeywords?: string[];
  /** 0.8.363 (E, NXh6logE, Formless Predator's Fluid Form: "Choose a 1st-level at-will attack power that you
   *  know. That power gains the beast form keyword while you are in beast form."): keywords the card has only while its
   *  user is in beast form — NOT in `keywords`; read through conditions.ts `powerKeywordsOf`. */
  keywordsInBeastForm?: string[];
  kind: 'attack' | 'utility' | 'trait' | 'feature';
  /** 0.8.348 (D-LEADERS, Never Again — Ceaseless Guardian 30: "Trigger: You or an ally in the burst dies. … You spend one
   *  or two healing surges but do not regain hit points for spending these healing surges. The target does not die, and
   *  the target regains hit points equal to his or her surge value for each healing surge you spent"): the death of the
   *  holder or of an ally within `range` squares is undone before it lands (`engine/leaderRules.ts preventDeath`). */
  preventsDeath?: { range: number; maxSurges: number };
  /** ENGINE_SCHEMA 62: the card prints "Melee or Ranged weapon" — its area and attack kind follow the weapon in
   *  hand and are re-aimed by `SwapWeapon` (the seat compiles the half the wielded weapon delivers at Start). */
  dualWeapon?: boolean;
  /** 0.8.319 (IeWqW2A9CkdMkO2xfczP): a hero's Ranged Basic Attack follows the weapon in hand — seated at
   *  Start whatever is held, bound to the hand holding a ranged or thrown weapon and re-bound by `SwapWeapon`
   *  (`bindRangedBasic`), refused while neither hand holds one (`rangedBasicRefusal`). `base` is the attack total
   *  WITHOUT the ability modifier and the weapon's proficiency and enhancement bonuses. */
  weaponBound?: { base: number };
  trigger?: TriggerDef;
  area: AreaSpec;
  targets: TargetSpec;
  /** 0.8.351 (O-FLOW-UX): what `attack.bonus` was built from, for the Targets panel's breakdown — display only, set
   *  only when the parts add up to the bonus (attackParts.ts). Item powers and companion attacks carry it. */
  attackParts?: Array<{ label: string; value: number }>;
  attack?: {
    vs: DefenseKey;
    /** Monsters: the statblock number. PCs: the resolved workup total. */
    bonus: number;
    /** Attack kind for predicates/OA rules (melee/ranged/close/area). */
    kind: AttackKind;
    /** Weapon powers: OAs and "basic" flags. */
    weapon?: boolean;
    implement?: boolean;
    /** 0.8.309 (Dual Strike): the hand this attack is made with, when the card marks one — "Strength vs. AC
     *  (off-hand weapon)" on a secondary stage. The WHOLE swing follows it: the proficiency and enhancement of
     *  that weapon are what the roll pays, and the stage's unmarked weapon terms roll its die. Absent on every
     *  card that wields one weapon, and a stage that names no hand keeps the main one, as it always did. */
    hand?: 'main' | 'offHand';
    /** 0.8.317 (E1): the RANGED half of a "Melee or Ranged weapon" card compiled to its melee half — "Strength vs.
     *  AC (melee) or Dexterity vs. AC (ranged)". A throw (`thrownHalf`) rolls this total, and its primary damage
     *  adds `damageAbility` ("1[W] + Dexterity modifier damage (ranged)") instead of the melee half's. */
    rangedHalf?: { bonus: number; damageAbility?: AbilityKey };
    /** 0.8.317 (E1): "Secondary Attack: Beast's attack bonus vs. AC" — the stage is made BY the owner's beast
     *  companion, from its own square, with its own attack bonus (its seated basic attack's number, plus `bonus`). */
    companion?: 'beast';
    /** 0.8.353 (T-TARGET, Split the Tree): "Make two attack rolls, take the higher result, and apply it to both targets" /
     *  "make two attack rolls and use the higher (lower) result" / "make the attack roll twice and use either result" —
     *  `dice` d20s are rolled and one kept. `shared`: the kept roll is made ONCE for the use and serves every target.
     *  `when`: the card's condition for the extra dice ("if you are hidden from the target"); absent = always. */
    rolls?: { dice: number; keep: 'higher' | 'lower'; shared?: boolean; when?: Predicate };
  };
  hit: Effect[];
  miss: Effect[];
  effect: Effect[];
  /** Secondary attack chained after the primary hits (or always). */
  secondary?: PowerDef;
  secondaryAlways?: boolean;
  /** 0.8.311 (Predator's Flurry): "You shift 2 squares AND THEN make a secondary attack" — the
   *  secondary waits for the Effect line (its move) to finish instead of swinging at the reaction stage, so the
   *  target it picks is one the shift reached. */
  secondaryAfterEffect?: boolean;
  /** 0.8.318 (tracker tJ5w8K3pmwH4uXucoe3B — Specter of Doubt): the secondary is NOT swung after the hit — it is
   *  the card's answer to a failed save ("Each Failed Saving Throw: You can make the following secondary attack as a
   *  free action"), offered through the save-ends effect's `Duration.eachFailedSave`. */
  secondaryOn?: 'eachFailedSave';
  /** Update 1 (S5, attack.secondaryProse): the secondary is made only when this holds — "Make a melee secondary
   *  attack against the target if it is adjacent to you" (Stroke of Doom). Evaluated with the primary's target. */
  secondaryRequires?: Predicate;
  /** "If both attacks hit" riders (ENG-6). */
  bothHit?: Effect[];
  requirement?: string;
  /** Session E: the requirement as a predicate the engine enforces (`requirement` stays the display text). */
  requires?: Predicate;
  /** Update 1 (S5, move.shiftBeforeAfter): movement the actor makes BEFORE the attack ("Before the attack, you
   *  teleport to a square adjacent to the target" — Relentless Stride; "Before the attack, you move your speed" —
   *  Precise Assault). Applied after the action is paid and before the attack is declared; `planTargets` lets the
   *  target be that much farther away, and a target still out of reach afterwards loses the attack. */
  before?: Effect[];
  /** Update 1 (S5, attack.multiHit): movement between the swings of one use ("You shift 3 squares after each
   *  attack" — Darting Grace Strike; "After the first attack and after the second attack, you can shift 1
   *  square" — Cruel Cage of Steel). Each effect's `timing` says which gaps. */
  betweenAttacks?: Effect[];
  /** Update 1 (S5, attack.basicAttackWrap): the use IS a charge — "You charge and make the following attack in
   *  place of a melee basic attack" (Goring Charge). `Attack` with it charges along the engine's path and this
   *  card is the charge attack; without a legal charge the use is refused. */
  charge?: 'required';
  /** Appendix D #4: a ranged/area attack that does not provoke. */
  noProvoke?: boolean;
  sustain?: 'minor' | 'move' | 'standard';
  /** 0.8.353 (O-GRAMMAR-D): what the card's Sustain line does besides keeping the effect — see `SustainSpec`. */
  sustainSpec?: SustainSpec;
  special?: string;
  chargeable?: boolean;
  /** 0.8.317 (tracker ei1pepxu7RotLWCHK53X — Rhino Strike): the card is the ATTACK OF A CHARGE and nothing
   *  else — "Requirement: You must charge and use this power in place of a melee basic attack" (Rhino Strike and
   *  thirteen more), "Special: You must charge as part of this attack" (Radiant Charge). `chargeable` is set beside it,
   *  so the Charge command offers the card (`chargeSubstitutes`, `Legality.preview.chargeOptions`); any other use of it
   *  is refused before anything is spent. A card whose use IS a charge (`charge: 'required'`) keeps its own path. */
  chargeOnly?: boolean;
  /** 0.8.348 (F-CONJ): "This power follows the use of the power Static Mote." — the card is used by the engine when
   *  the parent's conjuration ends (`ConjurationThenUse`), never pressed on its own. The parent's NAME. */
  firedBy?: string;
  /** 0.8.317 (Rhino Strike): a charge whose attack is THIS card moves without provoking opportunity attacks — "If
   *  you're using a shield, the movement during your charge does not provoke opportunity attacks" (`when` = the
   *  shield), "The charge's movement does not provoke opportunity attacks" (Bounding Assault), "You do not provoke
   *  opportunity attacks for movement made during this charge" (Land Shark Charge). `when` is judged for the charger;
   *  absent, the charge never provokes with its movement. */
  chargeNoProvoke?: { when?: Predicate };
  basic?: 'melee' | 'ranged';
  /** 0.8.295 (schema 64): a card the printed text lets STAND IN for a basic attack without being one — "You can use this
   *  power in place of a melee basic attack" (Hold Fast, Wicked Strike, Opportunist's Rend; `when: 'any'`), "When making
   *  an opportunity attack, you can use this power in place of a melee basic attack" (Grappling Strike, Probing Attack,
   *  Fading Strike under Hunter Fighting Style; `when: 'opportunity'`), "When charging, you can use this power in place
   *  of a melee basic attack" (`when: 'charge'` — `chargeable` carries it too), "This power counts as / can be used as a
   *  melee basic attack" (Eldritch Strike, Virtuous Strike, Sonnlinor's Hammer; `when: 'any'`), "You can use this power
   *  as a ranged basic attack" (Magic Missile, Eldritch Bolt; `kind: 'ranged'`). The opportunity-attack window offers
   *  the melee ones beside the basic attack (`Decision.options`, `TakeOA.powerId`); a charge accepts the chargeable
   *  ones. A basic attack an ALLY grants ("make a melee basic attack") still swings the plain basic. */
  basicSubstitute?: { kind: 'melee' | 'ranged'; when: 'any' | 'opportunity' | 'charge' };
  /** 0.8.330 (One-Two Punch): "If you hit both targets, you can deal your Sneak Attack damage to each target instead of
   *  just one" — the class features (by key) whose once-per-turn limit this attack lifts on a hit once EVERY one of its
   *  two or more targets has been hit. Each hit still needs what the feature needs (combat advantage). */
  eachTargetIfAllHit?: string[];
  /** Leader heals: usable once per round regardless of uses. */
  oncePerRound?: boolean;
  /** Update 1 (S4, resource.usage): "…but only once per turn" (Skald's Aura) — the turn-scoped counterpart. */
  oncePerTurn?: boolean;
  /** 0.8.312 (schema 75, Nature's Wrath): "ON YOUR TURN, you can mark each adjacent enemy as a free action" — a
   *  free action the owner may take at any point of its own turn and never off it (a free action is otherwise
   *  legal on anyone's turn). */
  ownTurnOnly?: boolean;
  /** 0.8.327 (schema 85): the cards sharing this id on one combatant are ONE power offered several ways — the
   *  poison-damage version a Power of Poison or Widow of Arach-Tinilith character may use instead, the larger
   *  area of a daily an enlargement reaches. Using any of them spends the power: while one member is expended,
   *  every member is refused. Encounter optional areas keep their shared use pool. */
  variantGroup?: string;
  /** Update 2 (W1-MAGE, schema 101): which CHOICE of its `variantGroup` this card belongs to, when the group's members
   *  are different powers and picking one holds for the day (a spellbook's pair: both ranges of one spell carry the
   *  same value). The first use records it in `Combatant.usage.chosen`; a card of another choice is then refused,
   *  expended or not, until an extended rest (engine/groupChoice.ts). Absent: the group is one power several ways. */
  groupChoice?: string;
  /** 0.8.331 (5q7iSrscb83CUyYVhOXR #7 — Feral Assault: "You can lose a healing surge when you use this power to
   *  either target a second creature or deal 2d8 extra damage with the attack"): this card is that option — using it LOSES
   *  this many healing surges (its `before` list loses them; a lost surge is not a spent one: no hit points, no "when you
   *  spend a healing surge" answers). Refused with fewer surges left; never chosen by the brain. */
  surgeCost?: number;
  /** 0.8.348 (D-WEAPONS, Well of Death: "An ally within 5 squares of you can lose a healing surge to allow you to deal an
   *  additional 2d8 necrotic damage"): this option's surge is an ALLY's — the nearest ally within `within` squares that
   *  has one (its `before` list loses it). Refused when no ally that close has a surge left; never chosen by the brain. */
  surgeCostAlly?: { within: number };
  /** 0.8.351 (O-WEAPONS — Symbol of Divine Reach, Totemic Spear): the card's printed range before the held item's
   *  squares were added. The seat stamps it on the cards an `implementRange:` / `spiritReach:` flag can reach, and the
   *  engine re-derives `area` from it whenever the hands change (engine/handsChange.ts), so a mid-fight swap to or away
   *  from the item moves the range. Absent = the area is fixed (every earlier setup). */
  heldAreaBase?: AreaSpec;
  /** Update 1 (S4, resource.usage): the use is refunded instead of spent when this holds — the Reliable
   *  keyword's `allMiss`, and the prose spellings on encounter powers ("If this attack drops a target to 0
   *  hit points, the power is not expended." — Dreadtheft). `PowerUsage.daily.reliable` stays the printed
   *  keyword; this is what the engine checks. */
  notExpended?: NotExpendedWhen;
  /** Update 1 (S4, resource.powerPoints): the psionic augment tiers, cheapest first. The seat picks one when
   *  the power is used (`AttackOptions.augment` = the tier's `cost`) and its fields REPLACE the base power's
   *  for that use; the points come from `PowerUsage.pool`. */
  augments?: PowerAugment[];
  /** Update 1 (S4, resource.powerPoints / resource.actionEconomy): what ONE use costs from `usage.pool`
   *  (default 1). A pooled power the text prices in points ("you can spend 2 power points to …") sets it. */
  poolCost?: number;
  /** Update 1 (S4, resource.actionEconomy): the card is a TEMPORARY power an `Effect.grantedAction` put on
   *  the subject's bar — the cost the sentence names, the effects paying it buys — and it leaves the bar
   *  when the granting clock ends. Never compiled from a card; only the engine makes one. */
  granted?: boolean;
  /** 0.8.330 (lane pn-wrong-auto-2 — "Until the end of the encounter, you can use a minor action once per round to deal 10
   *  cold damage to the target"): a granted card whose body names THE TARGET acts on the creature the granting power
   *  targeted, bound here when the grant is made. The card is still used like a personal card (the seat presses it, no
   *  aiming); `planTargets` takes this creature as its target, so "the target" in its effects is that creature and "you"
   *  is the user. Before this the granted card targeted its user, and "the target" was the user: the 10 cold damage hit
   *  the warlock. Never compiled from a card; only the engine makes one. */
  boundTargetId?: CombatantId;
  /** Class/source for predicate tags (lowercase). */
  className?: string;
  level?: number;
  /** Unparsed text the compiler could not express — the coverage audit
   *  and the NotAutomated event use this (fail loud). */
  notAutomated?: string[];
  /** Per-power modifiers (e.g. "+2 to the attack roll if the target is
   *  bloodied" written in the power). */
  modifiers?: Modifier[];
  /** The sheet listed no basic attack; the delve synthesized this one (B7) and the bar says so. */
  synthesized?: boolean;
  /** 0.8.351 (O-GRAMMAR-C item 3, Creation Secret: "You use a magic item's daily power"): the magic item this power is one of
   *  (`compileItemPower`) — a `usedPower` event carries it (`TriggerPayload.itemPower`, `filter.itemPower`). */
  fromItem?: string;
  /** Raw source lines for display. */
  text?: { attack?: string; hit?: string; miss?: string; effect?: string; target?: string; trigger?: string; range?: string };
  /** Monster area origin choice hint for the brain. */
  friendlyFire?: boolean;
}

export interface PowerInstance {
  def: PowerDef;
  expended: boolean;
  /** encounter powers with multiple uses. Update 1 (S4, resource.usage): also a daily's `uses` /
   *  `usesAbility` and a consumable's `charges` — seeded at setup, refilled by the rest that owns the
   *  window (a consumable is never refilled). */
  usesLeft?: number;
  /** Update 1 (S4, resource.actionEconomy): the condition whose clock keeps a GRANTED power on the bar;
   *  the instance is removed when that condition ends. */
  grantedBy?: EffectInstanceId;
  /** Currently sustaining an effect/zone (id). */
  sustaining?: EffectInstanceId | null;
}

// ── Combatant (§3.2) ──────────────────────────────────────────────────────

export interface Speeds { fly?: number; swim?: number; climb?: number; burrow?: number; teleport?: number; hover?: boolean;
  /** 0.8.348 (F-ALT): a stat block's "fly 6 (altitude limit 2)" (MM2 p.216): above it at the end of its turn, it crashes
   *  (engine/altitude.ts `fallIfUnsupported`). */
  altitudeLimit?: number;
  /** 0.8.348 (F-ALT): "fly 6 (clumsy)" (RC p.309, Clumsy): −4 to attack rolls and all defenses while flying — compiled
   *  to two `self.flying` modifiers (compileMonster). */
  clumsyFly?: boolean }

/**
 * Update 1 (S3, item.critDice): one alternate critical die from a magic item's Critical line — "+1d6 damage
 * per plus, or +1d10 damage per plus against a bloodied target" (Bloodhunter Totem), "+4d8 damage or +4d12
 * damage against dragons" (Dragonslayer Weapon). `expr` is already resolved against the item's enhancement.
 * The FIRST alternate whose predicate holds replaces the base `critDieExpr` (and its type); with none
 * holding the base die stands. A scope the predicate grammar cannot read never becomes an alternate — the
 * line says so in its note instead (fail loud).
 */
/**
 * 0.8.351 (O-WEAPONS): what an item's damage retype reaches (engine/damageRetype.ts). Every field narrows it; none set =
 * the 0.8.348 reading, every attack made with the item.
 *   kinds      the attack kinds ("melee attacks using this ki focus", "melee and close attacks with the staff")
 *   keywords   a keyword the power must carry ("your next divine power"; "the next necrotic or poison power")
 *   implement  an implement power only ("the next implement power you use")
 *   anyItem    not bound to the item's own attacks (gauntlets: "when you make a melee attack … that attack")
 *   next       the next qualifying attack only (an encounter or daily "the attack deals X damage instead")
 *   also       a second type the damage is as well ("acid damage and poison damage", "fire and radiant damage")
 *   clock      'turn' = until the end of the user's turn (Sunwrath); absent = the encounter
 */
export interface RetypeScope {
  kinds?: AttackKind[];
  keywords?: string[];
  implement?: boolean;
  anyItem?: boolean;
  next?: boolean;
  also?: string[];
  /** `nextTurn` (0.8.353, Scabbard of Sacred Might: "The next attack you make … before the end of your next turn"). */
  clock?: 'turn' | 'nextTurn';
  /** 0.8.353 (O-GEAR2 — Ghost Mask Ki Focus: "Trigger: You make an attack that targets AC. Effect: The attack targets Will
   *  instead. All damage from the attack is psychic damage."): the retype reaches only an attack against this defense
   *  (`vs`), and that attack is made against `vsTo` instead (engine/gearRiders.ts `gearAttackVs`). */
  vs?: DefenseKey;
  vsTo?: DefenseKey;
  /** 0.8.353 (O-GEAR2 — the gauntlets' riders): what a "next attack" card says happens to THAT attack — "On a hit, the target
   *  is also slowed until the end of your next turn" (`onHit`), "Hit or miss, creatures adjacent to the target of the attack
   *  take 1d6 acid damage" (`hitOrMiss`). Applied to each target of the stamped attack after its own hit (or miss) riders,
   *  the user as the actor and that target as the target (engine/gearRiders.ts). A damage rider lands only when the attack's
   *  power deals damage ("If the power doesn't normally deal damage, no extra damage is dealt"). */
  onHit?: Effect[];
  hitOrMiss?: Effect[];
  /** 0.8.353 (O-GEAR2 — Hellfire Staff, Sun Shield: "You can end this effect as a free (minor) action"): a switch the owner
   *  ends with its own control at this price (`EndEffect`; the view's `canEnd`), not by pressing the card again at the
   *  card's own action cost. */
  endAs?: 'free' | 'minor';
}

export interface CritDieAlternate {
  expr: string;
  /** The damage type the clause names ("fire"); absent = the attack's own type. */
  type?: string[];
  when: Predicate;
}

export interface WeaponInfo {
  name: string;
  /** 0.8.330 (Master's Blade, Armblade): the magic enchantment this weapon carries ("Master's Blade +1" on a longsword).
   *  A card's "with this weapon" names the ENCHANTMENT's item (`weaponName` predicate), and the seat names the weapon by
   *  its base item — so the predicate reads both. */
  enchantmentName?: string;
  /** 0.8.353 (O-GEAR2): what a HANDS-gated property grant (`WeaponPropertyGrant.whileWielding` — Bladestorm Technique's
   *  high crit "while wielding a rapier and an off-hand light blade") changed on this weapon, as it was before the grant:
   *  `applyWeaponPropertyGrants` records it, and the engine's every hands change (`restampWeaponGrants`) puts it back
   *  before the grants are read again against the new hands. `null` = the field was absent. */
  handsGrantBase?: { highCrit: boolean | null; brutal: number | null; reach: number | null; defensive: boolean | null; versatile: boolean | null; properties: string[]; ranged: { normal: number; long: number } | null };
  /** Minimum natural critical roll for attacks using this item; still must hit defense. */
  critRange?: number;
  /** Damage die expression per [W] ("1d8", "2d4"). */
  dieExpr: string;
  groups: string[];
  /** The item's Properties field, split and lowercased ("versatile", "defensive", "load free"). The typed
   *  flags below are what the engine reads; this list stays the printed truth. */
  properties: string[];
  highCrit?: boolean;
  brutal?: number;
  reach?: number;
  ranged?: { normal: number; long: number } | null;
  enhancement?: number;
  /** 0.8.317 (E1): the card's "Proficiency Bonus" (+2 / +3). The seat's resolved attack total is built on the MAIN
   *  weapon; an off-hand swing adds the difference between the two (with the enhancement difference). */
  proficiency?: number;
  /** 0.8.290: a superior implement's Accurate property (+1 to attack rolls made with it). Read by the seat, which
   *  stamps the bonus as an attack modifier scoped to implement attacks; the engine reads nothing here. */
  accurate?: boolean;
  /** 0.8.348 (D-WEAPONS): a superior implement's "Shielding" (+1 shield AC and Reflex until the start of the next turn
   *  after a hit with an attack power through it — seated as a trigger by heroSetup). */
  shielding?: boolean;
  /** Update 1 (S4, item.weaponProperty): the properties the compendium prints, typed. Built from the item
   *  data, never a name list.
   *  `versatile`  one-handed, +1 damage when held in two hands and nothing else is (PH p.218).
   *  `defensive`  +1 AC while a weapon is held in the other hand (an off-hand weapon, not a shield).
   *  `heavyThrown` / `lightThrown`  the melee weapon has a ranged mode; heavy throws off Strength, light
   *               off Dexterity, and `ranged` carries the distances.
   *  `load`       a minor (crossbow) or a free action (sling) to reload between shots.
   *  `small`      a Small wielder takes no two-handed penalty with it.
   *  `stout`      counts as a two-handed weapon for feats and powers though it is wielded one-handed. */
  versatile?: boolean;
  /** 0.8.348 (D-WEAPONS): the grip a versatile weapon is held in — the sheet's 1H/2H choice. 'two' = the
   *  Versatile +1 while the other hand is empty; 'one' = none; absent (a setup recorded before 0.8.348) = the old
   *  rule, both hands whenever nothing else is held. See combat/weaponGrip.ts. */
  grip?: 'one' | 'two';
  defensive?: boolean;
  heavyThrown?: boolean;
  lightThrown?: boolean;
  load?: 'free' | 'minor';
  small?: boolean;
  stout?: boolean;
  /** Crit dice from the enchantment ("1d6" per plus, already multiplied). */
  critDieExpr?: string | null;
  /** Update 1 (S3, item.critDice): the damage type the Critical line names ("+1d6 fire damage per plus");
   *  absent = the attack's own type. */
  critDieType?: string[];
  /** Update 1 (S3, item.critDice): alternate critical dice under a predicate ("or +1d10 per plus against a
   *  bloodied target"). The FIRST whose predicate holds replaces `critDieExpr` and `critDieType`. */
  critAlternates?: CritDieAlternate[];
  /** Update 1 (S3, item.critDice): what the Critical line applies BESIDES the dice, on a critical hit only
   *  ("and the target is dazed until the end of your next turn"). */
  critRiders?: Effect[];
  twoHanded?: boolean;
  offHand?: boolean;
  shield?: boolean;
  /** sHlLtCzaugYjDO3VJ3LA: a superior DOUBLE weapon (Adventurer's Vault: double axe, double sword, double flail,
   *  double scimitar, urgrosh). Wielded in two hands, but its secondary end counts as an off-hand weapon (with
   *  the Off-Hand property) — a wielder qualifies for "wielding two melee weapons" / an off-hand weapon (Twin
   *  Strike, Two-Weapon Fighting, the ranger's Two-Blade Fighting Style) without a separate item in the off
   *  hand. Read by `self.wielding`'s offhand/twoWeapons/handFree cases (modifiers.ts) as a fallback; the seat
   *  (heroSetup) normally also synthesizes an actual off-hand WeaponInfo from the same item so the secondary
   *  end can swing on its own numbers. Never makes the weapon `twoHanded` (it is not a two-handed weapon for
   *  versatile/shield purposes — RAW keeps double weapons their own category). */
  double?: boolean;
}

export interface AuraDef {
  id: string;
  label: string;
  radius: number;
  effects: ZoneEffects;
  /** Unconditional nearby standing effect using shared occupancy, without implicit aura shutdown.
   * Absence retains existing rules-aura behavior; dead/removed ownership boundaries are unchanged. */
  occupancyKind?: 'standing';
  /** Aura is off while the owner is bloodied/unconscious etc.; `canTakeOpportunityActions` = only while the owner could take an opportunity action (Rain of Steel). */
  activeWhile?: 'always' | 'notBloodied' | 'bloodied' | 'canTakeOpportunityActions';
  text?: string;
}

export type TraitKey = 'insubstantial' | 'phasing' | 'swarm' | 'flying' | 'hover' | 'invisible' | 'blindsight' | 'darkvision' | 'tremorsense' | 'truesight' | 'aquatic' | 'amphibious' | 'undead' | 'spiderClimb' | 'stealthy'
  /** Session E: cannot be flanked; opportunity attacks at full reach (RC: without it a reach-2 creature only threatens adjacent squares). */
  | 'immuneToFlanking' | 'threateningReach'
  /** Update 1 (S5, move.speedAndModes): "You ignore difficult terrain" as a standing feature (Feywild Grace's stance
   *  form is the condition of the same name). */
  | 'ignoreDifficultTerrain'
  /** Update 1 (SC1): the elf's Wild Step — difficult terrain is ignored on a SHIFT only; the dwarf's Stand Your
   *  Ground — an enemy's pull, push or slide moves this creature one square less (a friendly one moves it the full
   *  distance), and an attack that would knock it prone lets it roll a saving throw first. */
  | 'ignoreDifficultTerrainWhenShifting' | 'forcedMoveMinus1' | 'saveVsProne'
  /** 0.8.342 (Pitted Flowstone: "You can shift through enemies' spaces"): a SHIFT may pass through an enemy's space
   *  (never end in one); a walk, a run, a charge and a forced move still cannot (`canPassThrough`'s `shifting`). */
  | 'shiftThroughEnemies'
  /** 0.8.359 ("It takes four failed death saves to kill you" — Former Gladiator, Wandering Mercenary; "You die after
   *  failing four death saving throws, instead of three" — Never Surrender to Darkness; Death's Brink Armor): the
   *  creature dies on its FOURTH failed death saving throw (`deathSavesToDie`, conditions.ts). */
  | 'fourDeathSaves'
  /** 0.8.351 (O-FLIGHT): "When you fall, you reduce the falling damage you take by your Acrobatics check result instead
   *  of one-half your check result" (Slow Fall) — the whole check comes off (engine/falling.ts). */
  | 'slowFall'
  /** 0.8.351 (O-FLIGHT): "When you fall or jump down, you take only half normal falling damage and always land on your
   *  feet" (Catstep Boots) — half the fall's damage, never prone from a fall. */
  | 'halfFallDamage'
  /** 0.8.351 (O-GRAMMAR-B item 6 — Combat Medic: "You can administer first aid to stabilize a dying creature as a minor action,
   *  instead of a standard action"): the Stabilize command and First Aid's stabilize cost this creature a minor action. */
  | 'stabilizeAsMinor';

/**
 * 0.8.295 (schema 64): a FEAT's grant of a stand-in for the melee basic attack — "When you make an opportunity attack
 * with a heavy blade, you can use an at-will attack that has the weapon keyword instead of a basic attack" (Heavy
 * Blade Opportunity: `atWill`, `weaponKeyword`, `predicate` wielding a heavy blade); "You can use a power associated
 * with this feat in place of a melee basic attack when making an opportunity attack / when charging" (the Greater
 * Style feats — Red Cloak Rake, Hunting Spear Warder, Partisan Polearm Infantry: `powers` = the feat's Associated
 * Powers, `predicate` = the style's weapon scope). Read beside `PowerDef.basicSubstitute` by the opportunity-attack
 * window and the charge legality (`standsInForBasic`, movement.ts).
 */
export interface BasicStandIn {
  source: string;
  when: 'opportunity' | 'charge' | 'any';
  kind: 'melee';
  /** The named cards (case-insensitive). */
  powers?: string[];
  /** Any at-will attack card. */
  atWill?: boolean;
  /** …that carries the weapon keyword. */
  weaponKeyword?: boolean;
  /** 0.8.339 (Boots of the Mighty Charge): any ENCOUNTER attack card too. */
  encounter?: boolean;
  /** 0.8.339: a close burst card is admitted on a charge as well (the charge ends inside it, as Hydra Charge). */
  closeToo?: boolean;
  /** 0.8.339: the item daily this stand-in costs — spent when the charge swings a card only it admits; gone with the use. */
  spends?: PowerId;
  /** The feat's own scope (the weapon in hand), judged when the window opens. */
  predicate?: Predicate;
  /** A scope the grammar could not read — said on the sheet line, not enforced. */
  scopeNote?: string;
}

/**
 * A FEAT's standing leave not to provoke for an attack it names — Staff Expertise (HotFL/HotFK): "In addition,
 * when you make a ranged or an area attack with a staff as an implement, you don't provoke opportunity attacks
 * for doing so." RC p.246 lists a ranged or area attack made while an enemy is adjacent among the actions that
 * provoke; this is the printed exception to it, and it is about the ATTACK, never about movement (a movement
 * sentence is still the `noProvokeMove` condition). `predicate` is the scope the sentence names, judged against
 * the attack and the thing in hand at the moment the attack is declared; a scope the grammar could not read is
 * said on the sheet line and never silently enforced.
 */
export interface NoProvokeAttack {
  source: string;
  /** Which attack kinds the sentence covers. */
  kinds: Array<'ranged' | 'area'>;
  predicate?: Predicate;
  /** 0.8.331 (Harrowing Swarm Captain / Scout / Stalker: "You do not provoke an opportunity attack from the target of
   *  your attack"; Nimble Spellcaster: "… from the creatures you target with that power"): the exemption covers only
   *  the creatures the attack TARGETS — an adjacent enemy it does not target still gets its opportunity attack.
   *  Absent = every opportunity attack the attack provokes. */
  fromTargets?: boolean;
  /** 0.8.348 (D-SIGHT; Menacing Sorcery: "… do not provoke opportunity attacks from a creature subject to your shroud";
   *  Enmity's Eye: "… against your oath of enmity target, you do not provoke opportunity attacks from that target"): the
   *  exemption covers only the creatures that carry the owner's designation of this kind. With `fromTargets` too, only
   *  such a creature that the attack also targets. */
  fromDesignated?: 'quarry' | 'curse' | 'oath' | 'shroud';
  /** 0.8.348 (D-SIGHT; Enmity's Eye: "When you use evil eye of the Vistani …"): the exemption is for these powers only
   *  (lower-case names). */
  powerNames?: string[];
}

/**
 * 0.8.332 (5q7iSrscb83CUyYVhOXR #12 — Polearm Momentum, Martial Power): "Whenever you use a polearm or a
 * spear attack to push or slide a target 2 or more squares, you can also knock that target prone at the end of the
 * forced movement." A standing rider on the owner's own forced moves: when a push or slide its attack makes carries the
 * target at least `minSquares`, and the attack's wield satisfies `predicate` (a polearm or a spear — the weapon of a
 * weapon attack, or the weapon used as the implement of an implement attack: the druid's Alfsair Spear), the target is
 * knocked prone where it lands. "You can" — a benefit with no cost, applied without asking.
 */
export interface ForcedMoveProne {
  source: string;
  moves: ForcedMoveKind[];
  minSquares: number;
  predicate?: Predicate;
}

export interface Passives {
  auras: AuraDef[];
  /** 0.8.353 (O-MOVE-HEADS): a monster trait that makes an enemy's act provoke (engine/provokingActs1106.ts) — Fanatical Aura
   *  ("Any enemy that starts its turn adjacent to the cultist provokes opportunity attacks if it moves or shifts out of this
   *  aura": `shiftOutOfAura`), Swarming Wretches ("While two or more creatures with swarming wretches are adjacent to the same
   *  enemy, that enemy provokes opportunity attacks from adjacent creatures when it stands": `standsAmong`). */
  provokeTraits?: Array<{ kind: 'shiftOutOfAura'; radius: number; label: string } | { kind: 'standsAmong'; count: number; label: string }>;
  /** 0.8.332 (Polearm Momentum): prone at the end of a long enough push or slide the owner's attack makes. */
  forcedMoveProne?: ForcedMoveProne[];
  regeneration?: { amount: number; whileBloodiedOnly?: boolean; unlessDamageType?: string[] } | null;
  /** 0.8.330 (lane pn-wrong-auto-3): `attackKind` — a resistance to the damage of those attacks alone ("resist 5 to all damage
   *  from ranged attacks and area attacks" — Shield of Deflection); the packet must come from an attack of that kind. */
  resist: StandingResist[];
  vulnerable: Array<{ type: string; value: number }>;
  immune: string[];
  traits: TraitKey[];
  /** 0.8.325 (the Phase 3 attack pass's open case): the RANGES of the special senses a monster's Senses line prints —
   *  "blindsight 10", "truesight 6", "tremorsense 5" (compileMonster). Read by `specialSenseSees` (geometry.ts): a sense
   *  trait with no range recorded reads as unlimited. Absent = none recorded. */
  senseRanges?: Partial<Record<'blindsight' | 'truesight' | 'tremorsense', number>>;
  /** 0.8.353 (O-ITEMS2, plan decision 11): how the creature sees in poor light — low-light vision (dim light is not
   *  obscured for it) or darkvision (neither dim light nor darkness is). From a monster's Senses line or a race's Vision
   *  field; a card that grants darkvision adds the `darkvision` trait instead. Absent = normal vision. */
  vision?: 'lowLight' | 'darkvision';
  triggers: TriggerDef[];
  /** Feature flags the rules consult ('combatSuperiority', 'combatChallenge', …; 0.8.295: 'quickDraw', 'freeSheathe'
   *  price the SwapWeapon command). */
  features: string[];
  /** 0.8.295 (schema 64): the feats' basic-attack stand-ins (`BasicStandIn`). */
  basicStandIns?: BasicStandIn[];
  /** The feats that say a ranged or area attack of a named scope does not provoke (Staff Expertise). */
  noProvokeAttacks?: NoProvokeAttack[];
  /** Crit on 19–20 etc. */
  critRange?: number;
  /** Update 1 (S3, heal.secondWind): the action second wind costs this creature when a feature lowers it
   *  ("You can use your second wind as a free action" — Stoneheart Warrior; "as a minor action instead of a
   *  standard action" — the dwarf's Dwarven Resilience). Absent = the standard action the rules print. */
  secondWindAction?: 'minor' | 'free';
  /** Save bonus vs specific effect kinds ("+5 vs charm"). */
  saveBonuses?: Array<{ value: number; vs?: string }>;
  /** S7 (summon.spiritCompanion): what this creature's spirit companion carries when conjured (the Companion
   *  Spirit's Spirit Boon as an aura around the spirit), and the standing modifiers its owned creatures carry. */
  companionAuras?: AuraDef[];
  companionModifiers?: Modifier[];
}

export interface ActionBudget {
  /** One immutable eligibility snapshot per paid shared move action; used IDs cannot rejoin. */
  sharedMoves?: Array<{ eligible: CombatantId[]; used: CombatantId[] }>;
  /** Source companion's one normal activation this round; survives command-mode and owner-presence changes. */
  companionActivation?: { round: number; turnId: CombatantId };
  standard: number;
  move: number;
  minor: number;
  /** 0.8.330 (Timeless Locket — "You take a standard action, which you cannot use to make an attack"): how many of
   *  `standard` were granted not to make an attack. An attack is paid only from the others (`canPayAction`); anything
   *  else spends these first. Absent = none. Cleared when the creature's turn starts. */
  standardNoAttack?: number;
  /** Round in which this creature used its immediate action; null = it has one. Spent until the start of its own
   *  next turn (PHB p.268), not the next round: `startTurn` gives it back (turns.ts `refreshImmediate`). */
  immediateUsedRound: number | null;
  /** What `immediateUsedRound` held when this turn's start gave the immediate back — absent when it held nothing. A
   *  turn put off (`Delay`, or the turn a resumed delayer steps in front of) takes that back (`withholdImmediate`). */
  immediateUsedBeforeTurn?: number;
  /** Active-turn ids in which this creature has spent its opportunity action. The id is the current turn holder,
   *  even when another creature provokes during a granted action. Cleared as each matching turn starts. */
  oaUsedThisTurnAgainst: CombatantId[];
  actionPoints: number;
  apUsedThisEncounter: boolean;
  /** Free-action trackers (once per round/turn features). */
  freeUsedThisTurn: string[];
  /** Charged this turn: no further actions except free. */
  charged: boolean;
  ran: boolean;
  /** Squares still available in the current move action, if one is open. Phase 3 (movement pass, RC Slowed): `moved`
   *  counts the squares this move action has entered so far and `slowedAtStart` says it began slowed — a creature
   *  slowed partway through it stops once 2 squares are behind it (absent on older records: the rule is not read). */
  moveInProgress: { remaining: number; mode: MoveMode; moved?: number; slowedAtStart?: boolean } | null;
  /** 0.8.315: a charge whose MOVE is still running — the attack it owes when that move finishes (RC p.240: a
   *  charge is one action, a move and then an attack). It is parked on the charger rather than on the move's
   *  suspension because a seat's opportunity-attack window suspends and re-suspends the move, and the rebuilt
   *  suspension carries only the remaining path. `stopped` is Combat Superiority's answer: the movement ended
   *  before the charger arrived, so there is no attack and the standard stays spent. */
  /** 0.8.331 (fix-engine-1003): `apAction` — the standard action the charge spent was the one an action point bought
   *  (`history.apActionPending`), so its attack is "the attack you spend an action point to make". */
  chargePending?: { targetId: CombatantId; powerId: PowerId; path: Cell[]; stopped?: boolean; apAction?: true;
    /** 0.8.351 (F-MISC): the charge command's misc numbers, for the charge's own attack. */
    misc?: { miscAttack?: number; miscDamage?: number } } | null;
  /** Delay/ready bookkeeping. */
  delaying?: boolean;
  /** 0.8.342: the creature whose turn the delayer comes back after (`Delay.afterId`); cleared with the delay. */
  delayAfterId?: CombatantId | null;
  readied?: { trigger: string; powerId: PowerId; targets?: CombatantId[]; creatureId?: CombatantId | null } | null;
}

/** Session E: the trigger vocabulary a player can ready an action against. Each maps onto an engine
 *  event point: an enemy ends its move adjacent to me / enters my reach / attacks me / moves /
 *  a door opens / a named creature starts its turn. A raw `TriggerWhen` is still accepted. */
export type ReadyTrigger = 'enemyEndsAdjacent' | 'enemyEntersReach' | 'attacksMe' | 'enemyMoves' | 'doorOpens' | 'creatureActs';

export interface Designations {
  quarryOf: CombatantId | null;
  cursedBy: CombatantId[];
  oathOf: CombatantId | null;
  shroudsBy: Array<{ by: CombatantId; stacks: number }>;
}

export interface CombatantStatus {
  dying: boolean;
  /** 0.8.348 (D-TRAITS, the revenant's Unnatural Vitality: "When you drop to 0 hit points or fewer and are subjected to
   *  the dying condition, you can choose to be dazed, instead of falling unconscious"): dying, but conscious and dazed —
   *  it acts, it makes death saving throws, and a failed one drops it unconscious (`conditions.ts dyingOut`). */
  dyingConscious?: boolean;
  deathFailures: number;
  /** Stable = death saves stop until damaged again. */
  stable: boolean;
  dead: boolean;
  /** Removed from the encounter (killed and cleaned up, or fled). */
  removed?: boolean;
  /** 0.8.351 (V-TABLE-B, plan decision 26): on another floor of a campaign table's map — off the board (`removed` is set
   *  too, so nothing on this floor sees, targets, flanks or waits for it) but still in the roster, its hit points,
   *  conditions and initiative kept, until `SetAway` / `SwitchFloor` brings it onto the floor the fight is on. The
   *  number is the floor it is on. */
  away?: number | null;
  hidden: boolean;
  /** Sides that have seen this combatant at least once. */
  seenBy: Side[];
  /** Enemies: has this combatant's room made contact? Others: always true. */
  alerted: boolean;
  /** Ids this creature is currently aware of (surprise model). */
  awareOf: CombatantId[];
  /** Grabbing whom. */
  grabbing: CombatantId[];
}

export interface CombatantHistory {
  /** 0.8.353 (T-WARLORD-C, Fearless Rescue): how many opportunity attacks this creature has provoked this encounter (one per
   *  `OAProvoked`), and the count when its last walk inside a use began (`attackId`) — "for every opportunity attack you
   *  provoke while moving to the target" is the difference. */
  oaProvoked?: number; oaWalkMark?: { attackId: string; count: number };
  /** 0.8.353 (T-FIGHTER15, Storm of Blows): the creatures a use's chained repeats (`usePower.chainPick`) have attacked, keyed
   *  by the first use's attack id — the next repeat is aimed at a creature not on it (engine/repeatChain1106.ts). */
  chainTargets?: { attackId: string; ids: CombatantId[] };
  /** Matching damage disables the standing regeneration on its next start-of-turn. */
  regenerationSuppressed?: boolean;
  /** 0.8.331: the regeneration CONDITIONS (by id) matching damage suppressed for the next start-of-turn (`unlessDamageType`). */
  regenSuppressedIds?: string[];
  attacksThisTurn: number;
  movedThisTurn: boolean;
  shiftedThisTurn: boolean;
  /** 0.8.351 (O-GRAMMAR-B item 2): it teleported during its own turn (reset at its turn start). */
  teleportedThisTurn?: boolean;
  /** 0.8.362 (E2, Fey Charge): the power a charge's teleport leg expended, to come back if the charge attack hits
   *  (`chargeTeleportKeepOnHit`); cleared when the charge attack resolves and at the creature's turn start. */
  chargeTeleportRefund?: PowerId;
  /** 0.8.339 (Unseen Shot): set by the `remainHidden` effect during an attack; the reveal reads and clears it. */
  remainHiddenAttack?: boolean;
  /** 0.8.344 (Veiled Missile's "You can make a Stealth check to become hidden" on its Hit line): the attack during which a
   *  card's own Stealth check hid this creature AFTER the attack had revealed it. The attack's reveal (attack.ts) reads
   *  and clears it, so the new hiding is not stripped by the swing that granted it. */
  hidAfterAttack?: string;
  /** 0.8.340: the enemies this creature has tried to feint (Bluff for combat advantage) this encounter — once each. */
  bluffedIds?: CombatantId[];
  squaresMovedThisTurn: number;
  /** Coverage batch 1 (what a creature did DURING ITS TURN, read at its boundary — "if the target does not attack you
   *  during its turn", "if it doesn't move at least 2 squares during its turn … Shifting doesn't count"): every creature
   *  an attack of its targeted this turn; the squares of its own shifts this turn; the squares a power of its own moved
   *  it this turn (an effect's shift or move lands without walking, so `squaresMovedThisTurn` never saw them). Reset at
   *  turn start; optional so a recorded state from before them reads as none. */
  attackedThisTurn?: CombatantId[];
  /** 0.8.325 (Gt4Cjwz1G5IBGKistBng — Rain of Hammers Ki Focus: "Make an at-will attack against an enemy that
   *  you already hit with an attack during this turn"): every creature an attack of this one HIT during its current
   *  turn. Reset at turn start with `attackedThisTurn`; optional so a recorded state from before it reads as none. */
  hitThisTurn?: CombatantId[];
  /** 0.8.348 (D-GRAMMAR item 5, World in Winter: "if you hit at least one enemy with a divine attack power that turn"): the
   *  keywords of the powers whose attacks hit an ENEMY during this creature's current turn. Reset with `hitThisTurn`. */
  hitEnemyKeywordsThisTurn?: string[];
  /** 0.8.330 (Dancing Cobra): every creature this one made an opportunity attack against during the turn now running,
   *  WHOSEVER turn it is. Cleared at the start of every turn; optional so a recorded state from before it reads as none. */
  oaAgainstThisTurn?: CombatantId[];
  shiftedSquaresThisTurn?: number;
  effectMovedSquaresThisTurn?: number;
  /** 0.8.308 (Whirling Step): the squares the creature's MOST RECENT move or shift passed
   *  through, the one it started in first and the one it ended in last. "one or two enemies that are adjacent to
   *  you at some point during the shift" needs the path, not the destination; an effect-driven shift lands on a
   *  chosen square rather than walking, so the path is rebuilt from the reachability map (`trailCells`) exactly
   *  as a `MoveTrail`'s zone is. Overwritten by every landed move; optional so a state recorded before it
   *  existed reads as absent. */
  lastMovePath?: Cell[];
  /** 0.8.351 (O-ITEMS — Armor of Transport): the square this creature's last teleport left (`teleportTo`). */
  lastTeleportFrom?: Cell;
  /** 0.8.351 (O-ITEMS — Sonic Burst): the squares the creature's last effect-driven walk took, and the round (`remainder`). */
  lastEffectWalk?: { squares: number; round: number };
  /** 0.8.353 (T-LOE2, plan decision 10): the seats asked on THIS creature's current move — those that let an interrupt window
   *  on it go (`declined`: not asked again during the move) and those that ticked "ask me again this move" (`askAgain`:
   *  asked at every moment of it). Reset as each move begins (walkSeatAsks.ts). */
  walkSeatAsks?: { declined: CombatantId[]; askAgain: CombatantId[] };
  /** Schema 61: the distinct enemies whose squares this creature moved through this turn (`passThroughEnemies`
   *  budget). Reset at turn start; optional so a recorded state from before it existed reads as none. */
  passedThroughThisTurn?: CombatantId[];
  /** pass69 (conditions GAP-1 and GAP-2): standard/move/minor actions actually SPENT this turn, counted where
   *  `spendAction` pays them. RC p.229's dazed limit is one action *on its turn*, not a budget read once at turn
   *  start, so a daze that lands mid-turn has to be enforced against a count of what has already been taken; and
   *  RC p.240's Delay ("you must delay before taking any actions on your turn") needs the same count instead of a
   *  full standard+move+minor budget as its proxy. Reset at turn start; optional so a recorded state written
   *  before this counter existed reads as 0. */
  actionsTakenThisTurn?: number;
  /** pass69 (conditions GAP-1): actions GRANTED this turn beyond the turn's own budget — an action point
   *  (RC p.235, "an extra action") and a power's `regainAction`. A dazed creature's one action grows by each of
   *  them, which is the engine's recorded ADJUDICATION on dazed + action point. Reset at turn start. */
  extraActionsThisTurn?: number;
  /** Designation dice used this round, per designation key. SC1 (schema 16): the `quarry` key is cleared at the
   *  START OF THE OWNER'S TURN, not the round's — PHB: "If you have dealt Hunter's Quarry damage since the start of
   *  your turn, you cannot deal it again until the start of your next turn." */
  designationDiceUsedRound: Record<string, number>;
  /** Update 2 (Track G, G-b): the striker's extra damage this creature has added to the attack in flight — which
   *  feature's dice went onto which target — so the hit can say so once its damage has landed (`strikerDamage`). One
   *  attack at a time: the next attack's first dice replace it. */
  strikerDice?: { attackId: string; dealt: Array<{ targetId: CombatantId; which: StrikerFeature }> };
  sneakUsedRound: number | null;
  secondWindUsed: boolean;
  /** 0.8.353 (O-LEADERS2 — Epic Recovery: "You can use your second wind twice per encounter"): second winds taken this
   *  encounter; `secondWindUsed` is set once they reach the creature's budget (engine/leaderUses1106.ts). */
  secondWindsTaken?: number;
  /** 0.8.353 (O-LEADERS2): the pooled Channel Divinity cards used this encounter ("not the same power twice"). */
  cdUsedThisEncounter?: PowerId[];
  /** 0.8.353 (O-LEADERS2 — Fey Command: "the ally can teleport 1 square before or after the attack"): the teleport an ally's
   *  card gave this creature for the attack its action point bought, offered at its own seat before that attack. */
  apTeleportOffer?: { squares: number; label: string };
  powersUsedThisRound: PowerId[];
  /** Full Discipline's action-point exception applies only in the round the point was spent. */
  actionPointSpentRound?: number | null;
  /** Update 1 (S4, resource.usage): the turn-scoped counterpart, for "…but only once per turn". */
  powersUsedThisTurn: PowerId[];
  lastAttackedBy: CombatantId | null;
  /** Divine Challenge: did the paladin engage a marked enemy this turn? */
  engagedMarkedThisTurn?: boolean;
  lastDamagedRound?: number | null;
  /** Triggers fired this turn/round (once-per keys). */
  triggersFiredThisTurn: string[];
  /** 0.8.317 (E1 fix round): once-per keys cleared at the start of EVERY creature's turn (`filter.oncePerAnyTurn` —
   *  "the first time … during a turn"); `triggersFiredThisTurn` clears at the holder's own turn start. */
  triggersFiredAnyTurn?: string[];
  triggersFiredThisRound: string[];
  /** Once-per-encounter trigger keys. */
  triggersFiredThisEncounter: string[];
  /** 0.8.349 (D-ITEMS — Blink Shirt, Dancer's Slippers: "You regain the use of this power but cannot augment it again
   *  during this encounter"): power ids whose augment tiers are withheld until the encounter ends. */
  noAugmentThisEncounter?: string[];
  /** Rounds at which this combatant first became bloodied. */
  firstBloodiedRound?: number | null;
  /** Round in which this combatant's turn last started (delay/ready re-entry guard). */
  turnStartedRound?: number | null;
  /** Where the creature stood when its turn started (Shadow Walk's "moved 3+ squares"). */
  turnStartPos?: Cell | null;
  /** Has the creature started a turn in the current fight? (First Strike; cleared at encounter end.) */
  actedThisEncounter?: boolean;
  /** 0.8.331: the delve-turn record of the action point spent this turn — `apActionPending` until the standard action it
   *  granted is used, then `apAttackId` names the attack that action made (`filter.apSpentOn`, `filter.apAttack`).
   *  `firstTurnOfEncounter`: this turn is the creature's first in the fight (a delay before acting undoes First Strike's
   *  "has acted"). */
  apActionPending?: boolean;
  apAttackId?: string | null;
  firstTurnOfEncounter?: boolean;
  /** 0.8.330 (lane pn-wrong-auto-2): where the creature stood the last time the zones and auras looked at it — the square a
   *  step left. A zone or aura is ENTERED only by a step from outside it (RC: entering is moving into it); a step within
   *  it is not an entry. Unknown (a state written before this) reads as outside, the old behaviour. */
  zonePos?: Cell | null;
}

export interface Combatant {
  id: CombatantId;
  /** 0.8.351 (O-LEADERS): choices a feature asks for (`Effect.featureChoice`) — Elemental Breach's damage type. */
  featureChoices?: Record<string, string>;
  name: string;
  side: Side;
  controller: Controller;
  kind: CombatantKind;
  /** Monster combat role ('brute', 'artillery', …); PCs carry the class role
   *  ('striker' | 'defender' | 'leader' | 'controller') for bots. */
  role: string | null;
  className?: string | null;
  groupRole: GroupRole;
  level: number;
  size: CreatureSize;
  /** Footprint edge in cells (medium 1, large 2, huge 3, gargantuan 4). */
  sizeCells: number;
  /** 0.8.354 (squeezeSpace1110.ts): the creature's FULL size while it has the `squeezing` condition — `sizeCells` is then
   *  the squeezed space it stands in (one size smaller: RC p.203). Absent when it is not squeezing. Set and unset with the
   *  condition (conditions.ts); nothing else writes it. */
  squeezedFrom?: number;
  reach: number;
  speed: number;
  speeds: Speeds;
  pos: Position;
  moveMode?: 'ground' | 'fly' | 'swim' | 'climb' | 'burrow';
  /** 0.8.317 (round 2): squares above the ground under it (absent = on the ground). Height = `pos.elev` + this
   *  (`geometry.heightOf`); set by `ChangeAltitude` and the `rise` effect, cleared by a landing or a fall
   *  (engine/altitude.ts). */
  altitude?: number;
  /** 0.8.351 (O-FLIGHT): a HIGH-ALTITUDE fall under way (RC p.209: "such a creature falls 500 feet during its first turn
   *  of falling … If none of those actions expressly halts the fall, the creature falls 500 feet at the end of the turn")
   *  — the squares fallen so far, whether it fell while flying (its fly speed comes off the landing) and whether the fall
   *  is a knock-down (engine/falling.ts). Absent = not falling. */
  falling?: { squares: number; wings: boolean; knockedProne: boolean; /** "round:turnIndex" of the turn it began in (its first turn of falling). */ started?: string };
  /** 0.8.351 (O-FLIGHT): the skills the creature is TRAINED in (a hero's sheet; absent for a monster, whose stat block's
   *  Skills line lists only its trained skills, so a key in `skills` is training). Read for "Trained only" checks —
   *  Acrobatics to reduce falling damage (engine/falling.ts). */
  trainedSkills?: string[];
  hp: number;
  maxHp: number;
  tempHp: number;
  bloodiedValue: number;
  surges: number;
  /** Surges per day (extended rest restores to this). */
  surgesPerDay: number;
  surgeValue: number;
  /** Base defenses (the engine adds typed bonuses + condition math). */
  defenses: Record<DefenseKey, number>;
  /** Fully derived defense bases while Wild Shape's beast form is active. */
  beastFormDefenses?: Record<DefenseKey, number>;
  /** 0.8.351 (F-MISC): the table's standing misc number on each defence (`SetMiscDefense`), a "misc" term
   *  in every defence the engine builds for it. Absent / 0 = none. */
  miscDefense?: Partial<Record<DefenseKey, number>>;
  saveBonus: number;
  abilities: Record<AbilityKey, number>;
  halfLevel: number;
  skills: Record<string, number>;
  initiativeBonus: number;
  /** Perception (passive = 10 + this). */
  perception: number;
  stealth?: number;
  conditions: ConditionInstance[];
  marks: { markedBy: CombatantId | null; feature?: string | null; effectId?: EffectInstanceId | null };
  designations: Designations;
  actions: ActionBudget;
  powers: PowerInstance[];
  passives: Passives;
  status: CombatantStatus;
  modifiers: Modifier[];
  usage: {
    itemDailiesUsed: number; milestones: number;
    /** Shared use pools (PowerUsage.pool → uses left); Update 1 (S4) adds 'pp', the psionic power points. */
    pools?: Record<string, number>;
    /** Update 1 (S4, resource.powerPoints): each pool's maximum, so a short rest knows what to refill to. */
    poolMax?: Record<string, number>;
    /** Update 2 (W1-MAGE, schema 101): the day's choice in each choice group (`variantGroup` → `groupChoice`): the
     *  spell prepared from a spellbook slot. Written by the first use, kept through short rests, cleared by an
     *  extended rest. */
    chosen?: Record<string, string>;
  };
  weapon: WeaponInfo | null;
  offHand: WeaponInfo | null;
  implement: WeaponInfo | null;
  /** 0.8.318: the setup's `unarmedDie` — what a [W] rolls while `weapon` is null (absent: the old 1d8). */
  unarmedDie?: string;
  /** 0.8.351 (O-TRAITS — Bladed Stalker: "Your unarmed attack gains the high crit weapon property"): an unarmed attack
   *  (the empty hand, or a held weapon of the Unarmed group) rolls the high-crit dice. The setup's own flag. */
  unarmedHighCrit?: boolean;
  /** 0.8.353 (O-GEAR2): unarmed attacks have the brutal N property ("Your unarmed attack gains the brutal 1 property") —
   *  the empty hand's weapon dice reroll results of N or lower. The setup's own number (absent: none). */
  unarmedBrutal?: number;
  /** 0.8.353 (O-GEAR2): unarmed attacks have the reach property (reach 2 with the empty hand). Absent: reach 1. */
  unarmedReach?: number;
  /** 0.8.353 (O-GEAR2): the feature grants that give a wielded weapon a property (traitSentences.ts
   *  `WeaponPropertyGrant`), kept so the engine reads them again on every hands change (`restampWeaponGrants`) — a grant
   *  gated on the two hands (Bladestorm Technique) follows a mid-fight swap whatever path made it. Absent: nothing is
   *  re-read (every earlier setup replays unchanged). */
  weaponGrants?: import('./traitSentences.js').WeaponPropertyGrant[];
  /** True when the adapter resolved implement eligibility; null then means no eligible implement. Absent preserves legacy fallback. */
  implementResolved?: boolean;
  /** S2a (I4): the armor worn and the shield carried (PcSetup.armorCategory / armorType / shield). */
  armorCategory?: string | null;
  armorType?: 'light' | 'heavy' | 'none' | null;
  shield?: 'light' | 'heavy' | null;
  characterId?: string | null;
  roomId?: string | null;
  /** Summons/conjurations: who owns it (acts on their turn). */
  ownerId?: CombatantId | null;
  /** S7: what kind of owned creature this is and whose turn it acts on (absent on an owned monster in an older
   *  record = a summon acting on its owner's turn, as before). */
  companion?: CompanionInfo;
  history: CombatantHistory;
  xp?: number;
  /** Stationary attackers (a trap's swing, kind 'object'): never in the
   *  initiative order, never a target, never occupying a square; they act
   *  only when their trap springs (turns.ts springTrap). */
  stationary?: boolean;
  /** 0.8.348 (lane G-GEN): a PATROL — a garrison member walking a passage on the exploration clock (`advancePatrols`,
   *  turns.ts) until it or its room is alerted. `route` is the squares it walks back and forth, `i` where it stands on
   *  it, `dir` the way it is going. Only setups that name one carry it, so every record made before has none. */
  patrol?: PatrolState;
  /** Session F: a stationary attacker that DOES take turns — a turret
   *  trap. It joins the order when its room is alerted, fires from its
   *  square, and is retired when its object is destroyed or disarmed. It
   *  is still invisible to every other rule (never a target, never a
   *  flanker, never counted by checkEncounterEnd). */
  acts?: boolean;
  /** pass69 (object targets): a DESTRUCTIBLE delve object seated as a combatant — a
   *  ward stone, a barricade, any generator object that declares hit points and is not
   *  a trap's stationary attacker. It is a legal target for attacks that admit objects
   *  and takes damage through the normal intake; it never gets a turn, never provokes,
   *  never flanks and is never counted for victory (every one of those rules already
   *  tests `kind === 'object'`). A trap attacker (`stationary` without this flag) keeps
   *  its Session D behaviour exactly: untargetable, undamageable. */
  objectTarget?: boolean;
  /** `inHand` (0.8.317 round 2): the potion has been retrieved from the belt (RC p.244 "Requires Potion in Hand");
   *  absent = on the belt. */
  consumables?: Array<{ id: string; name: string; kind: 'potionHealing' | 'potionTempHp' | 'other'; amount: number; uses: number; inHand?: boolean; /** 0.8.353 (B-HYB3): an assassin poison vial (Poison Use). */ assassinPoison?: boolean }>;
  creatureType?: string[];
  /** 0.8.353 (O-REROLL-C): a hero's race (lowercase), from the sheet — what "an elf ally" / "a drow or eladrin ally" reads. */
  race?: string;
}

// ── Encounter objects, zones, conjurations ────────────────────────────────

export interface EncounterObject {
  id: ObjectId;
  kind: 'door' | 'trap' | 'ward' | 'chest' | 'plate' | 'lever' | 'statue' | 'custom';
  label: string;
  cells: Cell[];
  hidden: boolean;
  /** Perception DC to notice while hidden. */
  perceptionDc?: number;
  /** Traps: attack power + trigger. `initiative` is a TURRET — it rolls
   *  initiative with its room and attacks from its square every round
   *  until it is destroyed (hit points) or disarmed. */
  trap?: { power: PowerDef; trigger: 'plate' | 'proximity' | 'door' | 'initiative'; disarmDc?: number; disarmSkill?: string; armed: boolean; radius?: number; oneShot?: boolean; attackBonus?: number };
  hp?: number;
  maxHp?: number;
  defenses?: Record<DefenseKey, number>;
  roomId?: string | null;
  /** Ward: buff it grants while standing. */
  buff?: { attack?: number; side: Side };
  destroyed?: boolean;
  xp?: number;
  data?: Record<string, unknown>;
}

export interface Zone {
  id: EffectInstanceId;
  label: string;
  ownerId: CombatantId;
  sourcePowerId?: PowerId;
  cells: string[];
  effects: ZoneEffects;
  duration: Duration;
  /** Ids that already took the enter effect this turn (once per turn; 0.8.330: cleared at the start of every turn — it
   *  had cleared once a round). */
  enteredThisTurn: CombatantId[];
  /** 0.8.330 (`ZoneEffects.oncePerTurn`): `<round>:<turn index>:<creature id>` for each creature the zone has affected
   *  in the turn under way — kept apart from `enteredThisTurn`, the enter receipts. */
  tickedThisTurn?: string[];
  createdRound: number;
  /** Sustain bookkeeping mirrors duration.sustain; kept for view speed. */
  sustainedThisRound?: boolean;
  /** Turn-relative durations arm at the owner's next turn start. */
  armed?: boolean;
  /** S6 (zone.special): the shape the zone was made with, so a zone that follows a creature can be re-centred. */
  shape?: AreaSpec;
  /** S6: the creature the zone stays centred on ("the zone moves with you, remaining centered on you"). */
  follows?: CombatantId;
  /** S6: "you can end the zone as a minor action" — the `EndEffect` command's cost. */
  endAs?: 'free' | 'minor' | 'standard';
  /** 0.8.318 (round 3): the levels the zone reaches (`zoneBandFor`, engine/effects.ts); absent = every height. */
  band?: { low: number; high: number };
  /** 0.8.348 (D-GRAMMAR item 2): `endAs` only on the owner's own turn ("… as a free action during your turn"). */
  endOwnTurn?: boolean;
  /** 0.8.348 (D-GRAMMAR item 5): the zone's own growth rule (World in Winter). */
  grow?: ZoneGrow;
  /** 0.8.351 (O-GRAMMAR-A item 4): what each sustain does besides keeping the zone (Incendiary Cloud grows by 1). */
  onSustain?: Effect[];
  /** 0.8.351 (O-GRAMMAR-C item 5): the card's other Sustain lines (Feylights' Sustain Standard grows the zone). */
  sustainAlt?: SustainAlt[];
  /** 0.8.351 (O-GRAMMAR-A item 2): the zone's clauses for a second side (Mind's Bitter Betrayal's allies). */
  sides?: ZoneEffects[];
}

/** 0.8.351 (O-GRAMMAR-C item 5): another of a card's Sustain lines — its action and what that sustain does. */
export interface SustainAlt { action: 'minor' | 'move' | 'standard'; onSustain?: Effect[] }

/**
 * 0.8.353 (lane O-GRAMMAR-D — the Sustain lines O-GRAMMAR-A/-C left by hand): what a card's (first) Sustain line does
 * besides keeping the effect, read whole or not at all (oGrammarD.ts `readSustainSpec`). The Sustain command applies it to
 * whatever the use keeps up — the zone, the conjuration, or the sustained conditions of the use (`sustainUse`):
 *  - `move` — "you can move it 5 squares", "… your speed", "… to a different unoccupied square within range", "you can move
 *    its center to your location": the zone or conjuration moves with the sustain. The seat picks the square (an `areaAnchor`
 *    window with `relocate`, its current square among the options = stay put); the brain and the autopilot take the
 *    engine's pick (the square catching the most enemies, staying put on a tie);
 *  - `repeat` — "repeat the attack", "you make the attack again", "it repeats the attack": the sustain re-runs the card's
 *    attack (its attack, hit and miss lines, never the effect that made the zone) at no further cost. `target: 'same'` —
 *    against the use's target ("Repeat the attack against the target"); `'pick'` — any legal target, the seat's pick (a
 *    `chooseTarget` window, declinable), the engine's nearest enemy otherwise; `endOnMiss` — "On a miss, the power ends";
 *  - `requires` — the Sustain button is refused with the printed reason ("You must be in the zone to sustain it", "only if
 *    the target is bloodied", "If the target is within 5 squares of you …");
 *  - `cost` — what the sustain costs its user ("You take 5 psychic damage").
 */
export interface SustainSpec {
  move?: { squares: number | 'speed' | 'range'; toSelf?: boolean };
  repeat?: { target: 'same' | 'pick'; endOnMiss?: boolean };
  requires?: SustainRequirement[];
  cost?: Effect[];
  /** The line as printed (for the log and the refusals). */
  text: string;
}
export type SustainRequirement =
  | { kind: 'ownerInZone' }
  | { kind: 'targetWithin'; squares: number | 'range' }
  | { kind: 'targetBloodied' }
  | { kind: 'targetHasHitPoints' }
  | { kind: 'ownerNotBloodied' }
  | { kind: 'targetHas'; condition: ConditionKind };

/** 0.8.348 (D-GRAMMAR item 5): when a zone grows by itself — at the end of its owner's turn (`at: 'ownerTurnEnd'`), if the
 *  owner hit an enemy that turn with a power carrying `hitKeyword` (absent: any attack) — by `by` squares, never past `max`. */
export interface ZoneGrow { at: 'ownerTurnEnd'; by: number; max?: number; hitKeyword?: string }

/** S7: how a conjuration can be attacked. `defenses: 'owner'` = the owner's effective defenses at the swing;
 *  `threshold` = a single attack's damage that ends it (below it the hit does nothing); `hp` = a pool of its own. */
export interface ConjurationAttackable { hp?: number; defenses: Record<DefenseKey, number> | 'owner'; threshold?: number;
  /** 0.8.351 (O-CONJ-B — Intellect Prism: "It has a +4 bonus to all defenses"): added to every defense it is judged with. */
  defenseBonus?: number;
  /** 0.8.351 (O-CONJ-B — Intellect Prism: "hit points equal to your healing surge value"): the pool is filled from the owner
   *  when the conjuration is made (`hp` then holds it). */
  hpFrom?: 'surgeValue';
  /** 0.8.351 (O-CONJ-B — Call Forth the Seven Keys: "It has resist 20 to all damage"): subtracted from each blow. */
  resistAll?: number;
  /** 0.8.353 (T-WALLS2 — Wall of Webs: "each square of the wall has 10 hit points"): `hp` is EACH square's pool; a square
   *  brought to 0 leaves the wall (a gap) and the wall ends with its last square (engine/wallSquares1106.ts). */
  perSquare?: true;
  /** 0.8.353 (T-WALLS2): each square's hit points left (`perSquare`), by square key; a square not listed has `hp`. */
  squareHp?: Record<string, number>;
  /** 0.8.353 (T-WALLS2 — Wall of Webs: "The wall has vulnerable 5 fire"): added to a blow that carries that damage type. */
  vulnerable?: Array<{ type: string; amount: number }>;
  /** 0.8.353 (T-WALLS2 — Wall of Webs: "Any creature adjacent to the wall that hits it with a melee attack is immobilized
   *  (save ends)"): run on the attacker (as the target, the wall's owner as the source) when a melee attack hits it. */
  onMeleeHit?: Effect[] }
/**
 * 0.8.351 (lane O-CONJ-B — owed from 0.8.348 F-CONJ / 0.8.351 O-CONJ-A): what a conjuration DOES once it stands, beyond
 * its square, clock, move and attack.
 *  - `seesFrom` — "You can see, hear, and use psion powers as if you were in your fragment's space" (Shaped Consciousness,
 *    Manifest Dream Form): the owner sees from its square (contact, hidden creatures, the seat's fog);
 *  - `flanks` — "Your dream form can flank with your allies, and you gain combat advantage against any target your dream
 *    form is flanking";
 *  - `oaThrough` — "You can make opportunity attacks through each guardian as if you occupied its square" (Guardian Archons);
 *  - `coverFor: 'allies'` — "They grant partial cover to you and your allies" (Knights of Unyielding Valor), "The conjured
 *    guardians grant cover to allies but not enemies" (Spellplague Guardians): an enemy's attack on the owner's side that
 *    passes it is against cover;
 *  - `onDestroyed` — what its owner suffers when an attack destroys it: "you take damage equal to 5 + one-half your level"
 *    (the spirit companion), "you are dazed until the end of your next turn" (Intellect Prism) — run as the owner's effects;
 *  - `sustainRoll` — the Tentacles of Cryonax's "Sustain Minor: Roll a d6. On a 1, remove one tentacle. On a 6, add one
 *    tentacle …";
 *  - `expend` — the Seven Keys' "You can expend a keybearer as a free action during your turn to gain one of the following
 *    benefits. You can gain each benefit only once for each use of this power."
 */
export interface ConjurationSustainRoll { die: number; removeOn: number[]; addOn: number[]; addRange: number }
export interface ConjurationExpend { action: 'free'; ownTurn: true; benefits: Array<{ label: string; effects: Effect[] }> }
/** S7: the owner may move the conjuration (`MoveConjuration`). `withMove`: free once per turn beside a move action
 *  the owner takes, otherwise it costs a move action of its own. */
export interface ConjurationMove { squares: number | 'speed'; cost: 'move' | 'withMove' | 'minor' | 'standard' | 'free' }
/** S7: what a conjuration does to the creatures around it, as an aura of its own (the zone table's fields). */
export interface ConjurationAura { radius: number; effects: ZoneEffects }
/** 0.8.348 (F-CONJ — Static Mote): "At the start of your next turn, the mote disappears and you use the Static Mote Attack
 *  power." When the conjuration's clock runs out at its owner's turn start, the owner uses the named power from the
 *  square the conjuration occupied (`AttackOptions.fromCell`), paying any augment it picks from its own pool. `power` is
 *  the child card's NAME as printed; `fallback` is the child compiled from the parent's own summary field, used when
 *  the bar has no card of that name (the builder did not grant it). */
export interface ConjurationThenUse { power: string; fallback?: PowerDef }
/** 0.8.348 (F-CONJ — Shaped Consciousness): "You can see, hear, and use psion powers as if you were in your fragment's
 *  space." The owner may make a power matching the filter from the conjuration's square (`AttackOptions.fromConjurationId`).
 *  `className` is the class the card names ("psion powers"); `label` is what the seat's toggle calls the conjuration. */
export interface ConjurationOriginFor { className?: string; keyword?: string; /** "use your attack powers as if you were in the prism's space" (Intellect Prism). */ powerKind?: 'attack' | 'utility';
  /** "you can use powers as if you were there" (Manifest Dream Form): every power of the owner's. */ all?: boolean; label: string;
  /** 0.8.351 (O-CONJ-B — Tentacles of Cryonax: "While a tentacle persists, you can use the secondary power through it"): the
   *  one card (by name) made from it; `required` — that card is made only through one (never from the owner's square). */
  powerName?: string; required?: boolean }
/** S7 (summon.summon): the summoning rules' blanks, filled from the summoner when the creature is made. */
export interface SummonShared {
  /** "HP your bloodied value" (PHB2: a summon's hit points equal the summoner's bloodied value), or its surge value. */
  hp: 'bloodied' | 'surgeValue';
  /** "Defenses your defenses" — the summoner's base defenses, and its abilities for the commands' damage. */
  defenses: 'owner';
  /** A summon has no healing surges; when it drops to 0 hit points the summoner loses one (or hit points equal
   *  to its surge value with none left). Default true for a card compiled from the summoning rules. */
  loseSurgeOnDrop?: boolean;
  /** "Until all the weirds summoned by this power are reduced to 0 hit points, you do not lose the healing surge"
   *  — the surge is paid when the LAST creature this use summoned drops. */
  loseSurgeOnLast?: boolean;
}
/** S7: a creature the hero owns — a summon, the ranger's beast, the sentinel's animal, a familiar, or the delve's
 *  companion character. `acts: 'ownersTurn'` = it is skipped in the order and acts on its owner's turn with the
 *  owner's actions (a summon's command costs the summoner's action; the beast's attack costs the ranger's standard);
 *  `ownTurn` = it rolls its own initiative (the DMG2 companion character). `commandedRound` is the round the owner
 *  last commanded it (the Intrinsic Nature runs at the owner's turn end when it is not this round). */
export interface CompanionInfo {
  /** Source-verified movement rule; never inferred from generic ownership. */
  sharedMovement?: 'ranger-beast' | 'sentinel-animal';
  kind: 'summon' | 'beast' | 'animal' | 'familiar' | 'character';
  acts: 'ownTurn' | 'ownersTurn';
  label?: string;
  sourcePowerId?: PowerId;
  commandedRound?: number | null;
  intrinsic?: Effect[];
  shared?: SummonShared;
  commandAll?: boolean;
  /** 0.8.367 (lane S): the round the summoner spent its minor action moving this summon (the summoning rules' move
   *  command, given once per round). Absent on older records: no move command given yet. */
  moveCommandRound?: number | null;
}

export interface Conjuration {
  id: EffectInstanceId;
  label: string;
  ownerId: CombatantId;
  cells: string[];
  attack?: PowerDef;
  duration: Duration;
  attackable?: ConjurationAttackable | null;
  createdRound?: number;
  armed?: boolean;
  /** S7 (summon.spiritCompanion / summon.conjuration): the actor's spirit companion; the owner's leave to move it
   *  and the round it was moved for free beside a move action; the dismiss cost; what it does around it; whom it
   *  blocks; the power that made it (its aura is the owner's Spirit Boon when it is the spirit). */
  companion?: 'spirit';
  move?: ConjurationMove;
  movedFreeRound?: number | null;
  endAs?: 'free' | 'minor' | 'standard';
  aura?: ConjurationAura;
  blocks?: 'enemies' | 'all';
  sourcePowerId?: PowerId;
  /** 0.8.348 (F-CONJ): what the owner uses from its square when its clock runs out (Static Mote). */
  thenUse?: ConjurationThenUse;
  /** 0.8.348 (F-CONJ): the owner's powers it is an alternate origin square for (Shaped Consciousness). */
  originFor?: ConjurationOriginFor;
  /** 0.8.348 (F-CONJ): "It is immune to your attacks" — its owner cannot attack it (`AttackConjuration`). */
  immuneToOwner?: boolean;
  /** 0.8.351 (O-CONJ-B): see `ConjurationBehaviours` (types.ts, above `ConjurationSustainRoll`). */
  seesFrom?: true;
  flanks?: true;
  oaThrough?: true;
  coverFor?: 'allies';
  onDestroyed?: Effect[];
  sustainRoll?: ConjurationSustainRoll;
  expend?: ConjurationExpend;
  /** 0.8.353 (O-CONJ-D): its owner's Perception bonus while it stands adjacent to its owner (Intellect Prism, +3). */
  perceptionAdjacent?: number;
  /** 0.8.353 (T-WALLS2): how many squares up the wall stands (`conjure.height`); a mover wholly above it is not blocked
   *  by it. Absent = every height. */
  height?: number;
  /** 0.8.351 (O-CONJ-B): the conjurations one use made ("three elemental guardians") share this id — one Sustain keeps
   *  them all, one move action moves each of them, a benefit is taken once per use. Absent = a group of one. */
  groupId?: string;
  /** 0.8.351 (O-CONJ-B): the round the group's move action was paid ("You move each guardian up to 3 squares"). */
  groupMovedRound?: number | null;
  /** 0.8.351 (O-CONJ-B): the benefits taken from this use's group (`expend`), by index. */
  expendedBenefits?: number[];
}

// ── Decisions (reaction windows, choices) ─────────────────────────────────

export interface WindowOption { powerId: PowerId; label: string; actionCost: TriggerDef['actionCost'];
  /** 0.8.340: this option takes the trigger's augment tier N (1-based) — `then.augments[N-1]`, paid in power points. */
  augment?: number;
  /** 0.8.330 (lane pn-damage-interrupts): in a roll window (the attack roll's stage one, a failed saving throw), what the
   *  option does to the roll — so the banner says "+4: Heroic Effort" rather than calling every answer a reroll.
   *  `add` with `reroll` is the reroll's own bonus ("reroll the saving throw with a +2 power bonus"). */
  answer?: WindowRollAnswer;
  /** 0.8.351 (O-ITEMS — Skald's Armor: "The triggering enemy instead targets a creature of your choice adjacent to you"):
   *  the creature this option re-aims the attack at — one option per creature the seat may pick (an ally too); the
   *  answer names it (`React.targetIds` / `Interrupt.targetIds`). The first is the engine's own pick. */
  redirectTo?: CombatantId;
  /** 0.8.351 (O-GRAMMAR-C item 2): the card's trigger body read only in part — the clauses the engine leaves by hand if the
   *  seat takes it (`partialTriggerNotes`), said on the offer BEFORE it is taken. Absent when the card reads whole. */
  byHand?: string[];
  /** 0.8.353 (O-REROLL-C — `engine/damageDicePick.ts`): which of the hit's damage dice this option rerolls (indices into
   *  the dice as they lie, `dicePick` words in the label) — one option per pick where the card gives the seat a choice
   *  ("reroll a single damage die", "a number of damage dice equal to or less than …"); the answer names it
   *  (`React.dice` / `Interrupt.dice`). The first is the engine's own pick. */
  rerollPick?: number[];
  /** 0.8.353 (O-REROLL-C): the dice the pick shows, for the banner ("the 1 on a d10"). */
  dicePick?: string;
  /** Lane E1 (9roZh1E4 — Aegis of Assault and Eldritch Strike): a response that is "a melee basic attack" made
   *  with this card instead, one whose text lets it stand in for one ("This power counts as a melee basic attack"); the
   *  answer names it (`React.basicWith` / `Interrupt.basicWith`). Absent = the basic attack itself. */
  basicWith?: PowerId }

/** 0.8.330: see `WindowOption.answer`. */
export interface WindowRollAnswer { reroll?: boolean; rollTwice?: boolean; add?: number; addDice?: string; succeed?: boolean; as20?: boolean;
  /** 0.8.348 (D-REROLL): the option rerolls the hit's damage dice (the attacker's hit window) — keeping the new roll or the
   *  better of the two. */
  rerollDamage?: 'second' | 'higher';
  /** 0.8.351 (O-REROLL-B): a partial reroll — which dice ('one', 'each', 'atMost' with `rerollAtMost`); absent = the whole roll. */
  rerollDice?: 'one' | 'each' | 'atMost' | 'upTo' | 'max'; rerollAtMost?: number;
  /** 0.8.353 (O-REROLL-C): 'upTo' — at most this many dice (Staff of Fiery Might). */
  rerollCount?: number }

/** What every trigger window carries (Update 1, Phase 1 — A4): the event, the legal options, and the creatures
 *  the event is about, so a seat's answer resolves with the same payload the trigger was evaluated with. */
export interface WindowDecisionBase {
  id: DecisionId;
  forId: CombatantId;
  trigger: TriggerWhen;
  options: WindowOption[];
  /** 0.8.349 (D-ITEMS — Ring of the Radiant Storm): the power whose use opened the window, for an answer that regains it. */
  triggeringPowerId?: string;
  /** 0.8.351 (O-SIGHT-OA): a move's interrupt window opened as the move ENDS ('end') or as a teleport ARRIVES ('arrival')
   *  — the banner's words; absent for a walked step's windows and every other event. */
  moveMoment?: 'end' | 'arrival';
  /** 0.8.353 (T-LOE2, plan decision 10): the window was opened by a move's own interrupt pass (a step, its end) — letting
   *  it go means not being asked again during that move unless the seat ticks "ask me again this move"
   *  (`DeclineReaction.askAgain`); `askAgain` true = the seat ticked it earlier in this move (the box starts ticked). */
  walkPass?: true;
  askAgain?: true;
  deadlineMs?: number;
  attackId?: string;
  /** The creature that triggered the window (the attacker for an attack trigger, the mover for a move trigger) —
   *  the chosen reaction's `target`/`triggering` riders aim at it. */
  otherId?: CombatantId;
  /** The subject of the triggering event (the attacker for hit/missed, the hit ally for allyHit); the owner when absent. */
  subjectId?: CombatantId;
  /** The ally an ally* event is about (allyHit / allyAttacked / allyMissed). */
  triggeringAllyId?: CombatantId | null;
  /** The phase the window was opened in: an interrupt window shapes the event it answers. */
  phase?: 'interrupt' | 'reaction';
  /** The defense the triggering attack targets (defenseBonus 'attacked'). */
  vs?: DefenseKey | null;
  /** 0.8.312 (schema 75): the triggering attack's whole target list, kept on the window so a reaction the seat
   *  answers later still knows "wasn't targeted by the triggering attack" (the flurries' not-targeted riders
   *  had lost it the moment 0.8.311 made them offered). */
  targetIds?: CombatantId[];
  /** 0.8.330 (lane pn-damage-interrupts): a failed-save window — the saving throw as rolled (`natural`, `total`), what
   *  it was against, and whether it is a death saving throw — for the banner. */
  saveRoll?: { natural: number; total: number; against: string; death?: boolean };
  /** 0.8.330 (review fixes 2): a "you take damage" window opened before the damage lands outside a hit window (a miss's
   *  half damage) — the damage the creature would take and its types, so the seat's answer resolves with them
   *  ("resist 5 to the triggering damage type", "if your attack does more damage than the triggering attack"). An
   *  `attackHit` window carries its own (`damage`, `damageTypes`). */
  pendingDamage?: { amount: number; types: string[] };
  /** 0.8.353 (O-REROLL-D — `engine/checkWindow.ts`): a failed-check window — the skill check as rolled, its DC and what it
   *  was for — for the banner ("Your Thievery check: 9 (total 14) vs DC 20 fails as it stands"). */
  checkRoll?: CheckRollShown;
}

/** 0.8.353 (O-REROLL-D): a skill check as a window shows it. */
export interface CheckRollShown { skill: string; natural: number; total: number; dc: number; purpose?: string }

export type Decision =
  | (WindowDecisionBase & { kind: 'reaction'; defaultChoice: 'decline';
      /** 0.8.311: an offered no-action rider — a lapsed window USES this option instead of declining, and the
       *  decline control reads `declineLabel` ("Hold for a later hit"). */
      timeoutUses?: PowerId; declineLabel?: string;
      /** 0.8.342 (round 2, Pitted Flowstone): the power's own walk this window holds where it stands (an offer made as a
       *  shift enters an enemy's space) — it goes on, with whatever waited on it, once the window is answered
       *  (`resumeParkedWalk`). As `opportunityAttack.pending`. */
      pending?: PendingMove })
  /** Stage one of the roll reveal (S1): the attacker's seat has rolled and may reroll or add a bonus before the
   *  roll is judged. Opened only when the roll as it stands would miss. `forId` = the attacker, `otherId` = the target. */
  | (WindowDecisionBase & { kind: 'attackRoll'; natural: number; bonus: number; total: number; defaultChoice: 'keep' })
  /** Stage two (S1): the hit and its damage are known and not yet applied. `side: 'defender'` = the target's (or a
   *  protecting ally's) interrupts — hit-to-miss, damage reduction, rerolls; `side: 'attacker'` = the attacker's on-hit
   *  free actions (Power Strike, Backstab, "when you hit" item powers). `damage` is the amount rolled before extras. */
  | (WindowDecisionBase & { kind: 'attackHit'; side: 'defender' | 'attacker'; attackerId: CombatantId; targetId: CombatantId; natural: number; total: number; outcome: 'hit' | 'crit'; defense: number; damage: number; damageTypes: string[]; defaultChoice: 'decline';
      /** 0.8.330: an offered hit rider (Sneak Attack) — a lapsed window USES this option, and the decline control
       *  reads `declineLabel` ("Hold for a later hit"), as on the reaction window. */
      timeoutUses?: PowerId; declineLabel?: string })
  | { id: DecisionId; kind: 'opportunityAttack'; forId: CombatantId; againstId: CombatantId; provokedBy: ProvokeWhy; /** 0.8.351 (O-CONJ-C): with `provokedBy: 'act'`, the act (standing up, an attack). */ provokedAct?: ProvokeAct; commandCost?: { payerId: CombatantId; actionCost: 'immediateInterrupt' | 'opportunity' }; /** Schema 64: the cards that may stand in for the basic attack (`PowerDef.basicSubstitute`), offered beside it; `TakeOA.powerId` names one. 0.8.318: an opportunity-action card answering the provocation itself (`enemyProvokes`, Combat Agility) rides here too; `afterAction` = it resolves once the provoking action is over. */ options?: Array<{ powerId: PowerId; label: string; afterAction?: boolean; /** 0.8.330: the augment tier the card stands in at (`PowerAugment.basicSubstitute`), paid when taken. */ augment?: number }>; deadlineMs?: number; defaultChoice: 'take' | 'decline'; /** Phase 3 (movement pass): the power's walk this window interrupted (`PendingMove.walk`) and the effects queued after it — both go on once the window is answered. Absent for the Move command, whose suspension carries its own move. */ pending?: PendingMove;
    /** 0.8.351 (O-CONJ-A — Fire Hawk Attack): the creature has no opportunity attack here, only a follow-up card that answers
     *  the provocation (`options`); the window offers those and Let it go, never the basic attack. */
    responsesOnly?: true }
  /** 0.8.314 (KSDt0oCwMGokTBjSuipS): `canDecline` — the seat doing the sliding may leave the
   *  creature where it stands. RC p.211: forced movement is "up to" the printed distance and the mover may
   *  move the target fewer squares, including none. Set whenever this window belongs to the seat that owns
   *  the effect; an enemy's push on a PC never opens it. Answered by `ChooseForcedMoveDestination` with
   *  `decline: true` and no cell. `candidates` already holds every distance from 1 to N. */
  | { id: DecisionId; kind: 'forcedMoveDestination'; forId: CombatantId; moverId: CombatantId; move: ForcedMoveKind; squares: number; candidates: Cell[]; canDecline?: boolean; deadlineMs?: number; defaultChoice: 'engine'; pending?: PendingForcedMove }
  /** Update 1 (S5, move.destinationChoice): a seat's own shift, teleport or move from a power ("Teleport up to 5
   *  squares" — Fey Step; Nimble Strike's shift). `candidates` are every legal landing square the destination
   *  allows; `canDefer` = the move may also be taken AFTER the attack instead ("before or after you attack").
   *  Answered by `ChooseMoveDestination` (a cell, or `defer`); the default is the engine's heuristic. Opened only
   *  for a player-controlled mover when player reactions are not automatic, and only from a power's Effect line,
   *  its `before` list or a utility — a rider mid-swing keeps the engine's pick (Phase 9). */
  | { id: DecisionId; kind: 'moveDestination'; forId: CombatantId; moverId: CombatantId; mode: 'shift' | 'teleport' | 'move' | 'fly'; squares: number; reason: string; candidates: Cell[]; canDefer?: boolean; deadlineMs?: number; defaultChoice: 'engine'; pending: PendingMove }
  /** 0.8.309 (the 0.8.308 residual, Howl of Fury): WHERE A MID-LINE BLAST LANDS. `Effect.areaEffect` is a second
   *  area a card opens in the middle of a line ("You then howl in a blast 3 that includes the target"), and the
   *  engine used to place it on the anchor catching the most enemies without ever asking — a seat was told where
   *  its howl had landed, never asked. `options` are every LEGAL placement, best first, each with its anchor
   *  square and how many enemies it would catch; "that includes the target" has already excluded the anchors
   *  that miss the target, so every option here is one the card allows. `forId` is the seat that decides (the
   *  power's owner). The default — a timeout, `ResolveDecision`, the brain, a delve with auto reactions — is the
   *  engine's own first option, which is exactly what it placed before. */
  | { id: DecisionId; kind: 'areaAnchor'; forId: CombatantId; actorId: CombatantId; reason: string; area: AreaSpec; options: Array<{ cell: Cell; enemies: number }>; deadlineMs?: number; defaultChoice: 'engine'; pending?: PendingEffect;
      /** 0.8.353 (O-GRAMMAR-D — "Sustain Minor: The zone persists, and you can move it 1 square"): the window moves the owner's
       *  sustained zone or conjuration `effectId` to the square picked (a zone's centre, a conjuration's square). Its current
       *  square is one of the options (stay put); `then` — the rest of the sustain (its effects on the zone's creatures, the
       *  repeated attack) runs once the move is answered. The engine's answer is `options[0]` (best-first, staying put on a tie). */
      relocate?: { effectId: EffectInstanceId; what: 'zone' | 'conjuration'; label: string; then?: boolean };
      /** 0.8.317 (E1): the window places a whole POWER's area — a close blast's anchor or an area burst's centre — for a
       *  use the engine used to place itself: a seat's answer to a reaction window whose response is an area power
       *  (Thunder Riposte, Explosive Summons, Nulathoe's Concussive Demise…). The use waits on the answer, and so does
       *  the flow that triggered it. The engine's own answer (a timeout, the host) is the use with no placement named —
       *  exactly what the engine did before a seat could be asked, refusal and refund included (E1 fix round); the
       *  options only ever catch the creature a set-number response is aimed at. */
      pendingUse?: { power: PowerDef; targetIds?: CombatantId[]; triggeringId?: CombatantId | null; isOpportunityAttack?: boolean;
        /** 0.8.318 (round 3): a readied action's or a granted free use's own flags, kept for the use the seat places. */
        noProvoke?: boolean; autoTarget?: boolean;
        /** 0.8.317 (E1 fix round): what the window's trigger already charged — the card's use, the immediate or opportunity
         *  action and the trigger's own fired-record — so a use the placement cannot make hands all of it back, exactly as
         *  a refused response always has (0.8.314, `executeTrigger`). Absent when the response's other effects had already
         *  landed (then the cost stands, as it does there). `immediateUsedRound` is the value before this payment; `oa`
         *  the opportunity allowances this payment added (`refundAnsweredResponse`, engine/triggers.ts). */
        refund?: { key: string; label: string; expendedPowerId?: PowerId; immediateUsedRound: number | null; oa: string[];
          /** 0.8.330: exactly what the trigger spent of that card (engine/attack.ts `SpentUse` — a pool draw, one use, the
           *  card), given back by `refundUseOf`. Absent on a decision saved before 0.8.330: the card alone comes back. */
          spentUse?: { kind: 'expended' | 'use' | 'pool'; pool?: string; amount?: number; itemDaily?: boolean };
          /** 0.8.351 (O-REROLL-A): the grant the answer spent. */
          grant?: { holderId: CombatantId; id: EffectInstanceId } };
        /** 0.8.330 (War Cry): the use IS the card whose trigger already spent it — it spends nothing more. */
        prepaid?: boolean;
        /** 0.8.317 (E1 fix round): a hit by this use stops the triggering creature's movement (an opportunity action with
         *  Combat Superiority, an interrupt printed `stopMovement`) — the verdict the engine's own placement returned. */
        stopOnHit?: boolean;
        /** 0.8.317 (E1 fix round): the card's "after the attack is resolved" clauses, owed only once the use is made. */
        deferred?: Array<{ attackId: string; ownerId: CombatantId; targetId: CombatantId | null; triggeringId: CombatantId | null; label: string; text?: string; effects: Effect[]; optional?: boolean }> } }
  | { id: DecisionId; kind: 'knockOut'; forId: CombatantId; targetId: CombatantId; deadlineMs?: number; defaultChoice: 'kill' }
  | { id: DecisionId; kind: 'savePrompt'; forId: CombatantId; effectId: EffectInstanceId; candidates?:Array<{effectId:EffectInstanceId;label:string}>; bonus?:number; pending?:PendingSave; defaultChoice: 'roll' }
  | { id: DecisionId; kind: 'chooseTarget'; forId: CombatantId; reason: string; candidates: CombatantId[]; defaultChoice: 'engine'; /** 0.8.353 (O-MOVE-HEADS — Viper's Strike: "from an ally of your choice"): the pick is the ally that makes the opportunity attack against `moverId`, whose shift waits on it at square `at` (engine/provokingActs1106.ts). */ provokePick?: { moverId: CombatantId; at: string }; /** The effect waiting on the choice (Session E). */ pending?: PendingEffect; /** A scoped nested attack; its paid parent lives in state.suspended. */ pendingAttackUse?: PendingAttackUse;
      /** 0.8.318 (Specter of Doubt): the pick may be declined (`ChooseTarget` with `decline`); `declineLabel` names the
       *  decline control ("Make no attack"). The default (a timeout, `ResolveDecision`) is still the engine's pick. */
      canDecline?: boolean; declineLabel?: string }
  /** pass69 (GAP-7): a printed "you can EITHER x OR y" reached at runtime. `forId` is the OWNER of the acting
   *  creature — the seat that gets to pick. `options` are the printed branches in printed order, each with a
   *  stable `key` (its index as a string) and the printed words as its `label`; `reason` names the power. The
   *  default, taken by `ResolveDecision`, by a timeout and by every automatic path, is the FIRST printed
   *  branch, which is exactly what the engine did before a seat could be asked. `pending` carries the compiled
   *  `choose` effect so the answer applies the one branch and nothing else. */
  | { id: DecisionId; kind: 'chooseEffect'; forId: CombatantId; reason: string; options: Array<{ key: string; label: string }>; deadlineMs?: number; defaultChoice: 'first'; pending?: PendingEffect }
  /** pass69 (the party's short rest): the surge spend at a short rest, asked of the seat instead of taken by
   *  the host. RC p.263 / PHB p.263 — "the character can spend as many healing surges as he or she likes"
   *  — so `surges` is what the sheet holds now and `maxUseful` is the most that would restore anything
   *  (spending past maximum hit points is waste, never an option). `surgeValue`, `hp` and `maxHp` are the
   *  arithmetic the seat is shown. `recall` is present only when the seat's Sentinel animal is DISMISSED
   *  and one MORE surge would bring it back (HotFK, "Animal Companion"); an animal still on the board
   *  regains all its hit points free and is not in this window. `defaultSurges`/`defaultRecall` are the
   *  host's standing policy — one surge value at a time while below 80% of maximum, and yes to the recall —
   *  and are what `ResolveDecision`, a timeout and an automatic seat take. */
  | { id: DecisionId; kind: 'restSurges'; forId: CombatantId; surges: number; surgeValue: number; hp: number; maxHp: number; maxUseful: number; recall?: { companionId: CombatantId; label: string }; defaultSurges: number; defaultRecall: boolean; deadlineMs?: number; defaultChoice: 'host' }
  | { id: DecisionId; kind: 'hazardEntry'; forId: CombatantId; cell: Cell; defaultChoice: 'decline' }
  /** 0.8.317 (round 2): RC p.230, Dominated — "the dominator chooses a single action for the creature to take on the
   *  creature's turn: a standard, a move, a minor, or a free action. The only powers and other game features that
   *  the dominator can make the creature use are ones that can be used at will". Opened at the start of the
   *  dominated creature's turn for the DOMINATOR's seat (`forId` = the dominator; `dominatedId` = the creature).
   *  `options` are the legal at-will choices, each carrying the command the creature will take (built and checked
   *  by the engine as the creature's own); `moveCells` are the squares a walk can end in (the map lights them; the
   *  answer names one). The default — `ResolveDecision`, a timeout — leaves the pick to the engine's brain, which
   *  is what happened before a seat could be asked. */
  | { id: DecisionId; kind: 'dominatedAction'; forId: CombatantId; dominatedId: CombatantId; dominatorId: CombatantId; options: DominatedOption[]; moveCells: Cell[];
      /** 0.8.335 (PoFhzjkWTvezwzo9HnYV): the squares a RUN can end in — speed + 2, and the creature grants combat
       *  advantage until the start of its next turn (RC p.291). A superset of `moveCells`; absent when it cannot run (prone,
       *  forbidden) and on older records. `ChooseDominatedAction.run` names the run. */
      runCells?: Cell[]; deadlineMs?: number; defaultChoice: 'engine';
      /** 0.8.331 (5q7iSrscb83CUyYVhOXR #4): for a lit square the walk can reach by routes that provoke
       *  different creatures' opportunity attacks, those routes — fewest provoked first (the default) — for the dominator
       *  to name by index (`ChooseDominatedAction.route`). Absent / a square not listed = one route. */
      moveRoutes?: Array<{ cell: Cell; routes: DominatedRoute[] }> }
  | { id: DecisionId; kind: 'doubleMove'; forId: CombatantId; path: Cell[]; cost: number; defaultChoice: 'decline' };

/** 0.8.317 (round 2): one of a dominator's choices for the creature it dominates — "Bite → the goblin", "Charge the
 *  orc", "Drop prone", "Do nothing". `command` is the creature's own command (its actor id is the creature's). */
export interface DominatedOption { key: string; label: string; command: Command | null }
/** 0.8.331: one route of a dominated creature's walk — whose opportunity attacks it provokes (the seat names it by them:
 *  "Past the fighter"), and what it costs. 0.8.331 (fix-engine-1003): the window no longer carries the squares or the
 *  label (`path`, `label` — a record written before then still may); the route named is rebuilt for its one square when
 *  it is chosen (`dominatedRoutePath`), matched by `provokes` and `cost`. */
export interface DominatedRoute { provokes: CombatantId[]; cost?: number; label?: string; path?: Cell[] }

/** Update 1 (S5): the move parked behind a `moveDestination` decision — the effect, the creature it moves, and
 *  the effects that were queued AFTER it in the same list (they run once the move has landed, from the new
 *  square). */
export interface PendingMove {
  /** Serializable trigger context for effects following a chosen move. */
  continuation?: {
    power?:PowerDef|null;
    keywords?:string[];
    pausable?: boolean;
    triggeringId?: CombatantId | null;
    triggeringAllyId?: CombatantId | null;
    attackVs?: DefenseKey | null;
    triggeringDamage?: number | null;
    effectId?: EffectInstanceId | null;
    /** 0.8.296: the power's area, for a "to a square in the blast" destination answered after the window. */
    areaCells?: Cell[];
  };
  effect: Effect;
  actorId: CombatantId;
  moverId: CombatantId;
  targetId?: CombatantId | null;
  attackId?: string;
  powerId?: PowerId;
  powerName?: string;
  label?: string;
  where?: 'hit' | 'miss' | 'effect' | 'trigger' | 'trait' | 'aura' | 'zone' | 'command';
  rest: Effect[];
  vacated?: Cell | null;
  /** The heuristic's aim the window was opened with, for the engine's default answer (the card's own printed
   *  destination stays on `effect`; the window's candidates are bounded by that one only). */
  pickDestination?: MoveDestination;
  /** Phase 3 (movement pass): a walk already under way, parked on a seat's opportunity-attack window — where it
   *  began, its whole route (the destination last), the step still to take, and the running totals the rest of
   *  the walk carries on from (effects.ts `walkEffectMove`). */
  walk?: EffectWalkState;
  /** 0.8.351 (O-CONJ-C): an Effect line's teleport parked on a seat's interrupt window at its arrival — the square it left;
   *  the arrival's record and reactions, then `rest`, run once the window is answered (effects.ts `resumeParkedTeleport`). */
  teleportArrival?: { from: Cell };
  /** 0.8.353 (T-LOE2): the list parked on a seat's interrupt window at an Effect line's teleport DEPARTURE — where the creature
   *  stood and where it is going; it goes once the window is answered, unless the answer made the teleport fail. */
  teleportDeparture?: { from: Cell; to: Cell };
  /** 0.8.323 (Victim of the Feywild's square): the creature a pick around this move had chosen (`EffectEnv.chosenId`)
   *  and every pick of the list so far (`EffectEnv.pickedThisList`), restored when the window is answered so the
   *  move keeps its mover and a nested "one or two" pick after it still leaves the first creature out. */
  chosenId?: CombatantId | null;
  pickedThisList?: CombatantId[];
}

/** Phase 3 (movement pass): the running state of a power's own walk, flight or shift (effects.ts `walkEffectMove`). */
export interface EffectWalkState {
  mode: 'shift' | 'move' | 'fly';
  from: Position;
  route: Cell[];
  /** The index in `route` of the step still to take. */
  next: number;
  spent: number;
  moved: number;
  slowedAtStart: boolean;
  /** Seat takers already answered in this walk. */
  decided: CombatantId[];
  provoked: CombatantId[];
  /** 0.8.330 (`NoProvokeAmong`): enemies this walk does not provoke from — those adjacent at its start, and the first
   *  one it moved away from once that happened (`firstTaken`). */
  exempt?: CombatantId[];
  firstTaken?: boolean;
  /** 0.8.351 (O-SIGHT-OA): the walk parked on a seat's INTERRUPT window one of its own passes opened (`walkInterrupts`)
   *  — what is already done at the step it resumes from. */
  resumeAt?: WalkResume;
  /** 0.8.351 (O-SIGHT-OA): the walk had taken its last step and parked on the window its END pass opened — no step is
   *  left; the answer is in, so the end is not asked again (`endAsked`), and the move's record keeps whether a stop cut it
   *  short (`cutShort`). */
  ended?: boolean;
  endAsked?: boolean;
  cutShort?: boolean;
  /** 0.8.353 (T-LOE2): the squares the power gave the walk (what a re-opened destination pick offers the rest of), and
   *  the square ahead that closed after an interrupt (walkRecheck.ts) — the walk stopped short of it. */
  budget?: number;
  blockedAt?: { cell: Cell; reason: string; stoppedAt: Cell };
  /** 0.8.353 (O-FLIGHT-C): an aimed flight's climb (or dive) still to be made — a seat's opportunity-attack window the climb
   *  provoked parked the flight before it (flightEffects.ts `takePresetFlight`). The height to reach, the takers already
   *  asked (and the card's own exemption), so the climb asks only the rest when it goes on. */
  climbTo?: number;
  climbAsked?: CombatantId[];
}

/**
 * 0.8.351 (O-SIGHT-OA): where a walk parked on a seat's interrupt window takes up again. 'moved' — the pass before the
 * first step was asked; 'leave' — the step's opportunity attacks and its leave pass were asked (the step is still to take);
 * 'arrive' — the step landed (the walk resumes from the next one, after the reactions to the landing; `from` is the square
 * the landed step left).
 */
export interface WalkResume { pass: 'moved' | 'leave' | 'arrive'; from?: { x: number; y: number } }

/** A forced move parked behind the attacker's table-seat destination choice. The decision carries the
 *  enclosing effect-list tail; an attack hit frame separately retains its next rider index. */
export interface PendingForcedMove extends PendingEffect {
  rest: Effect[];
  continuation?: PendingMove['continuation'];
  vacated?: Cell | null;
}

export interface PendingSave extends PendingEffect {
  rest:Effect[];
  continuation?:PendingMove['continuation'];
}

/** An effect parked behind a `chooseTarget` decision: applied to the chosen creature when the
 *  seat answers (or to the engine's pick on timeout). */
export type PendingAttackUse =
  | {
      /** Optional for existing saved Aimed choices. */
      kind?: 'owned';
      powerId: PowerId;
      /** Trusted compiled wrapper benefit, never supplied by ChooseTarget. */
      attackObscurement: AttackObscurementRelief;
      triggeringId?: CombatantId | null;
    }
  | {
      kind: 'secondary';
      /** Child definition comes from the saved parent's power.secondary. */
      primaryTargetId: CombatantId;
      triggeringId?: CombatantId | null;
      /** pass69 residual 2: where an `origin: 'primaryTarget'` burst was placed when the window opened, so the
       *  answer resolves against the same square the seat was shown. */
      origin?: Cell | null;
      /** 0.8.317 (E1 fix round, Twin-Soul Strike): "The primary target or another creature" — the primary target is one
       *  of the choices, not excluded. */
      primaryAllowed?: boolean;
    };

/** pass69 (report wYR8UhPOKysFkfPyoTG5, Bone Crusher): the printed SCOPE of a vulnerability that names no
 *  damage type — "vulnerable 10 to WEAPON attacks", "vulnerable 5 to YOUR attacks". The vulnerability is to
 *  all damage, but only from an attack that answers the scope; a packet from anywhere else (an implement
 *  power, an untyped burst, ongoing damage, another creature) is untouched. `attacker: 'source'` means the
 *  creature that APPLIED the condition, which is what "your attacks" says on the card that grants it. A scope
 *  the grammar cannot read is never guessed: that sentence stays in `notAutomated`. */
export interface VulnerableScope {
  /** The attack's class, decided by the printed keyword the way `weaponAttack` already is. */
  attackClass?: 'weapon' | 'implement';
  /** Only attacks by the creature that applied the condition. */
  attacker?: 'source';
  /** 0.8.330 (Word of Diminishment's Rune of Destruction): only an opportunity attack's damage — "vulnerable 2 to all
   *  damage, but vulnerable 5 against opportunity attacks". Beside the unscoped 2 the larger number answers (the engine
   *  takes the highest vulnerability to the same damage), so the two never add. */
  opportunity?: boolean;
  /** 0.8.349 (D-ITEMS — Diamond Wand: "the next attack that hits that enemy deals 1 extra force damage"; Breach Bracers'
   *  "vulnerable 15 against the next attack that hits it"): the next ATTACK's damage only — the condition ends once an
   *  attack's damage has landed on the creature. */
  nextHit?: boolean;
}

export interface PendingEffect {
  /** 0.8.339 (Sacred Flame): the creature the pick before a `chooseEffect` window chose — carried so the branch answer resumes with it. */
  chosenId?: CombatantId | null;
  /** 0.8.353 (T-WARLORD-C, Fearless Rescue): the ally the trigger was about, kept across a seat's branch window. */
  triggeringAllyId?: CombatantId | null;
  effect: Effect;
  actorId: CombatantId;
  targetId?: CombatantId | null;
  /** 0.8.318 (Specter of Doubt): the creature whose event set the list off, kept across a seat's pick so what hangs on
   *  the pick still knows it (the primary target a stage attack is measured from). */
  triggeringId?: CombatantId | null;
  /** 0.8.297 (Flurry of Blows): the triggering attack's target list, so a packet answered after a chooser still
   *  knows whether its creature was targeted (`DamageSpec.notAttackTargetBonus`). */
  attackTargetIds?: CombatantId[];
  /** 0.8.309: the creatures THIS USE targeted (`EffectEnv.powerTargetIds`), so a `self.targetCount` gate and an
   *  `eachTarget` subject still answer the same way after the window is answered. */
  powerTargetIds?: CombatantId[];
  /** 0.8.298: the creatures the list had already damaged when this window opened (`EffectEnv.hitThisList`), so the
   *  picks after the answer still prefer a fresh creature. */
  hitThisList?: CombatantId[];
  /** 0.8.322 (Victim of the Feywild): the creatures the picks of this list had already chosen when this window opened
   *  (`EffectEnv.pickedThisList`), so a later "one or two" pick after the answer still leaves them out. */
  pickedThisList?: CombatantId[];
  /** 0.8.318 (owed round, Cosmic Vengeance): the answered hit was a critical hit (`EffectEnv.triggeringCrit`), kept
   *  across the owner's pick of the damage type so the branch's "if that hit was a critical hit" still knows. */
  triggeringCrit?: boolean;
  attackId?: string;
  powerId?: PowerId;
  powerName?: string;
  label?: string;
  where?: 'hit' | 'miss' | 'effect' | 'trigger' | 'trait' | 'aura' | 'zone' | 'command';
  /** pass69 residual 4: the riders the card printed AFTER this one, parked while the seat answers. An either/or
   *  window suspends the list the way a move window already does, so nothing printed after an "either … or"
   *  branch runs before the seat has said which branch it took; the remainder runs once, on the answer. */
  rest?: Effect[];
  /** pass69 review follow-up 3: whether the list this effect was parked out of could PAUSE. An effect applied
   *  from a window re-enters through `applyPendingEffect`, which has only this record to rebuild its
   *  environment from; without the flag a branch that opens a window of its own (a push asking for its
   *  destination) reported no pause, and whatever the card printed after it ran over the open window. */
  pausable?: boolean;
}

// ── Commands (§3.3) ───────────────────────────────────────────────────────

/** `squeeze` (Session E): half speed, −5 to attacks and grants CA while squeezing; a Large or bigger
 *  creature fits through a gap one size smaller. */
export type MoveMode = 'walk' | 'shift' | 'run' | 'crawl' | 'fly' | 'swim' | 'climb' | 'teleport' | 'squeeze';

/** Trusted relief on a compiled usePower effect, scoped to that nested attack use.
 *  Not a public command option: a caller cannot grant itself a wrapper's benefit. */
export interface AttackObscurementRelief {
  ignorePartialCover?: boolean;
  ignorePartialConcealment?: boolean;
  /** Positive magnitude of the largest remaining penalty. */
  maxCoverPenalty?: number;
  maxConcealmentPenalty?: number;
}

export interface AttackOptions {
  /** 0.8.351 (O-FLIGHT): where the use's own flight goes — Flyby Attack ("The dragon flies up to 12 squares and makes a
   *  bite attack at any point during the move"): the square its self fly-move ends in and the height it ends at, picked
   *  by its user. Absent = the engine's own pick (as before). Read once, by the first fly move of the user's own. */
  flight?: { to?: Cell; altitude?: number;
    /** 0.8.351 (O-FLIGHT-B): the square of the flight the inner attack is made from ('makes a bite attack at any point
     *  during the move'), and the height it is made at — the flight is split there: fly to it, attack, fly on (the rest
     *  of the card's squares) to `to`. Absent = the attack at the start of the flight (as before). */
    attackAt?: Cell; attackAltitude?: number;
    /** 0.8.353 (O-FLIGHT-C): the squares the leg to `attackAt` costs as planned — a route through an aerial difficult zone
     *  costs more than its distance along the floor. At least that distance (+ the climb past it), at most the card's
     *  squares; absent = that distance (as before). */
    attackLegSquares?: number };
  /** Manual predicate overrides keyed by modifier id/source. */
  manualOverrides?: Record<string, 'on' | 'off'>;
  /** Player asserts combat advantage the engine can't see (DM tables). */
  ca?: boolean;
  weapon?: 'main' | 'offHand';
  /** Augment / power-point spend (psionic). */
  augment?: number;
  /** 0.8.330 (Battlemind aspects): the augmentation at `augment` is the one this card grants (`GrantedAugment.from`,
   *  e.g. "Aspect of Living Stone") — added to the at-will as printed — rather than the at-will's own tier. */
  augmentFrom?: string;
  /** Session E: a declared coup de grace against a helpless target (auto-crit on a hit; damage ≥ its
   *  bloodied value kills). An ordinary swing at a helpless creature is just a hit with combat advantage. */
  coupDeGrace?: boolean;
  /** 0.8.342 (round 2 — Deft Strike): the half of a "Melee or Ranged weapon" card the seat chose for this use. Absent, the
   *  engine chooses as before (melee unless every target is beyond the card's reach, its own pre-attack move included,
   *  and a thrown weapon is in hand). Judged by `attackModeRefusal`; with `weapon` it names the hand of the ranged half. */
  mode?: 'melee' | 'ranged';
  /** 0.8.351 (O-WEAPONS): the damage type the seat picked where the card prints a choice ("choose cold or radiant
   *  damage", Dragon Breath's "acid, cold, fire, lightning, or poison"). Absent, or not one the card lists = the first
   *  listed, as before (`resolvedDamageTypes`). */
  damageType?: string;
  /** Attack from a conjuration's square (Flaming Sphere): the conjuration is the origin for reach/range/sight. */
  fromConjurationId?: EffectInstanceId;
  /** 0.8.348 (F-CONJ): attack from this square — the square a conjuration occupied when it ended into this power
   *  ("Close burst 3 centered on the square the mote occupied"). Internal: set by the engine, never by a seat. */
  fromCell?: Cell;
  /** 0.8.351 (O-CONJ-A): the squares of a several-conjuration card after the first (`conjure.count`; the first is the
   *  use's `origin`) — Guardian Archons' second and third guardian, in the order the seat picked them. */
  placements?: Cell[];
  /** 0.8.351 (F-MISC): the table's "misc" number for THIS use — added to each attack roll the use makes
   *  (`miscAttack`) and to each damage roll of its hits (`miscDamage`), as a "by hand" term in the breakdown and the
   *  log. Whole numbers within ±20 (`clampMisc`); absent or 0 = nothing. Never set by the engine for a nested swing. */
  miscAttack?: number;
  miscDamage?: number;
}

export type Command =
  | { type: 'Move'; actorId: CombatantId; path: Cell[]; mode: MoveMode; allowDoubleMove?: boolean; acceptHazard?: boolean;
      /** 0.8.331 (5q7iSrscb83CUyYVhOXR #3): the path is a drag's measured route, not one the seat drew square by
       *  square — the engine walks, to the same end square, a route that costs no more and provokes fewer opportunity
       *  attacks when there is one (`quietWalkRoute`). Absent = the path as given. */
      autoRoute?: boolean;
      /** 0.8.348 (F-ALT): a flight that ends at this many squares above the ground (0 = land). RC p.210: moving up or
       *  down costs nothing extra — the climb rides the path's squares one per step, and only what is left over is paid
       *  square for square (`verticalExtraCost`). Needs a fly speed (or a hover that lets it come down); never above the
       *  ceiling or a levitation's printed limit. Absent = it keeps the height it has. */
      altitude?: number;
      /** 0.8.351 (O-FLIGHT): the height after EACH square of a drawn flight (one per `path` step) — the seat set the
       *  height chip mid-route. RC p.210: each square along may also go 1 up or down for nothing; a leg that changes
       *  height by more pays the rest square for square. Overrides `altitude` (the last entry is where it ends). */
      altitudes?: number[] }
  | { type: 'StandUp'; actorId: CombatantId }
  /** 0.8.330: `acceptHazard` — the seat accepted entering hazardous terrain on the way (RC p.240 bars no terrain from a
   *  charge; the engine asks first, as for a walk). `path` ends in the square the charge ends in; when the route it
   *  draws is not a charge route, the engine finds one to that square (`chargeRouteTo`). */
  | { type: 'Charge'; actorId: CombatantId; targetId: CombatantId; path: Cell[]; powerId?: PowerId; acceptHazard?: boolean;
      /** 0.8.362 (E2, Fey Charge — `chargeTeleport:<n>:<power>`): the charge's first leg is a teleport to `to` (up to n squares,
       *  closer to the target), expending the named power; `path` is then walked from `to` (it may be empty). */
      teleport?: { to: Cell };
      /** 0.8.351 (F-MISC): the table's misc numbers for the charge's attack (`AttackOptions.miscAttack` / `miscDamage`). */
      options?: Pick<AttackOptions, 'miscAttack' | 'miscDamage'> }
  | { type: 'Attack'; actorId: CombatantId; powerId: PowerId; targetIds?: CombatantId[]; origin?: Cell; cells?: Cell[]; options?: AttackOptions }
  | { type: 'UsePower'; actorId: CombatantId; powerId: PowerId; targetIds?: CombatantId[]; origin?: Cell; cells?: Cell[]; options?: AttackOptions }
  /** `altitude` (0.8.317 round 2, review): sustaining a levitation that prints a move with the sustain ("Sustain Move:
   *  You move up to 3 squares up or down …" — Levitate) — the height the sustain takes it to, within that many squares
   *  of where it is and under its limit. */
  | { type: 'Sustain'; actorId: CombatantId; effectId: EffectInstanceId; moveTo?: Cell; altitude?: number;
      /** 0.8.351 (O-GRAMMAR-C item 5): sustain it with another of the card's Sustain lines (Feylights' Sustain Standard). */
      as?: 'minor' | 'move' | 'standard' }
  /** Update 1 (S6): the actor ends something of its own early — its stance (the "end stance" control; a free
   *  action), a zone or a condition whose clock says the owner can end it ("or until you end it as a free
   *  action", "you can dismiss the zone as a minor action": `Duration.untilEvent ends` / `Zone.endAs`, at the
   *  printed cost). `effectId` is the condition's, the zone's or the conjuration's id. */
  | { type: 'EndEffect'; actorId: CombatantId; effectId: EffectInstanceId }
  | { type: 'SecondWind'; actorId: CombatantId }
  /** ENGINE_SCHEMA 62 (0uaTAKwCwG3svttYmpZk): the seat changes what its hero wields mid-delve — the
   *  drawer's hand switcher used to save the sheet and leave the engine's copy as it was at Start, so a "Melee or
   *  Ranged weapon" card (Fading Strike) stayed ranged after the bow was put away. A minor action in combat on the
   *  actor's own turn (draw / stow), free while exploring. Cards flagged `dualWeapon` are re-aimed to the new hand. */
  | { type: 'SwapWeapon'; actorId: CombatantId; weapon: WeaponInfo | null; offHand: WeaponInfo | null; implement?: WeaponInfo | null }
  | { type: 'TotalDefense'; actorId: CombatantId }
  /** Session E: Aid Another is scoped — the aider attacks an adjacent enemy (DC 10 + half level) and the ally's
   *  +2 applies only against that enemy (attack: its next attack roll; defense: that enemy's next attack). */
  | { type: 'AidAnother'; actorId: CombatantId; allyId: CombatantId; mode: 'attack' | 'defense'; targetId?: CombatantId }
  /** Session E player verbs (RC p.240–246, p.152, p.182). */
  | { type: 'BullRush'; actorId: CombatantId; targetId: CombatantId; follow?: boolean }
  | { type: 'Grab'; actorId: CombatantId; targetId: CombatantId }
  | { type: 'MoveGrabbed'; actorId: CombatantId; targetId: CombatantId; path: Cell[] }
  | { type: 'Hide'; actorId: CombatantId }
  /** 0.8.348 (D-SIGHT; RC Stealth, "it succeeds at noticing you"): an active Perception check, a minor action, opposed by
   *  the Stealth check of each creature hidden from the searcher — one it beats is no longer hidden from it. */
  | { type: 'Search'; actorId: CombatantId }
  /** 0.8.340 (RC p.137 "Gain Combat Advantage"): Bluff vs the target's passive Insight; a success makes the target grant
   *  combat advantage to the user until the end of the user's next turn. A standard action, a minor with `bluffCaMinor`. */
  | { type: 'Bluff'; actorId: CombatantId; targetId: CombatantId }
  | { type: 'Jump'; actorId: CombatantId; path: Cell[] }
  | { type: 'FallProne'; actorId: CombatantId }
  | { type: 'AttackConjuration'; actorId: CombatantId; powerId: PowerId; conjurationId: EffectInstanceId;
      /** 0.8.353 (T-WALLS2): the square of a per-square wall the attack is aimed at (absent = the nearest in reach). */
      cell?: Cell }
  /** 0.8.351 (O-CONJ-B — Call Forth the Seven Keys): the owner expends one conjuration of a group that grants a benefit for
   *  it (`Conjuration.expend`); the engine asks which benefit (a `chooseEffect` window of the ones not yet taken). */
  | { type: 'ExpendConjuration'; actorId: CombatantId; conjurationId: EffectInstanceId;
      /** 0.8.353 (O-CONJ-D): the benefit (its index on the card) — the hero bot names the one it wants; a seat is asked. */
      benefit?: number }
  /** S7 (summon.conjuration): the owner moves its conjuration to `to` (its first cell; a shape keeps its footprint)
   *  under `Conjuration.move` — a move action, or free beside the owner's own move action this turn (`withMove`). */
  | { type: 'MoveConjuration'; actorId: CombatantId; conjurationId: EffectInstanceId; to: Cell }
  | { type: 'SpendActionPoint'; actorId: CombatantId }
  /** 0.8.342 (RC p.241, Delay: "you can act at any point after another creature's turn ends"): `afterId` — the creature
   *  whose turn the delayer comes back after (its initiative position). The engine resumes the delayed turn the moment
   *  that creature's turn ends (or its slot passes, if it fell); `ResumeDelayed` ("Act now") still works before then,
   *  and the delay still lapses if the delayer's own initiative comes round first. Absent = decide later. */
  | { type: 'Delay'; actorId: CombatantId; afterId?: CombatantId }
  | { type: 'ResumeDelayed'; actorId: CombatantId }
  | { type: 'Ready'; actorId: CombatantId; trigger: ReadyTrigger | TriggerWhen | string; powerId: PowerId; targetIds?: CombatantId[]; /** `creatureActs`: whose turn. */ creatureId?: CombatantId }
  | { type: 'EndTurn'; actorId: CombatantId }
  | { type: 'OpenDoor'; actorId: CombatantId; doorId: ObjectId }
  | { type: 'CloseDoor'; actorId: CombatantId; doorId: ObjectId }
  | { type: 'PickLock'; actorId: CombatantId; doorId: ObjectId }
  | { type: 'ForceDoor'; actorId: CombatantId; doorId: ObjectId }
  /** 0.8.317 (round 2): RC p.244, "Drink a Potion" / "Administer a Potion" — "Requires Potion in Hand". A potion on
   *  the belt is retrieved first (`RetrieveItem`, a minor action); `draw: true` takes it out as part of this command,
   *  paying that minor action before the drink's own cost. Quick Draw ("draw … an object, such as a potion … as
   *  part of the same action used to … use the object") makes the draw free; out of combat it is free anyway. */
  | { type: 'DrinkPotion'; actorId: CombatantId; consumableId: string; targetId?: CombatantId; draw?: boolean }
  /** 0.8.317 (round 2): RC p.244, "Retrieve or Stow an Item" — a minor action (free while exploring) that puts a
   *  potion from the belt in hand, ready to drink or administer. */
  | { type: 'RetrieveItem'; actorId: CombatantId; consumableId: string }
  /** 0.8.317 (round 2): the dominator's seat answers a `dominatedAction` window — one of its `options` by key, or
   *  `option: 'move'` with a `cell` from its `moveCells`. `actorId` is the DOMINATOR (the window is its). */
  | { type: 'ChooseDominatedAction'; actorId: CombatantId; decisionId: DecisionId; option: string; cell?: Cell; /** 0.8.331: the index of the route in the window's `moveRoutes` for `cell`; absent = the first (fewest provoked). */ route?: number;
      /** 0.8.335: with option 'move', the creature RUNS to `cell` (one of the window's `runCells`): speed + 2, and it grants
       *  combat advantage until the start of its next turn. */ run?: boolean }
  /** 0.8.317 (round 2): straight up or down to `altitude` squares above the ground (0 = land). A creature with a fly
   *  speed pays it as flying movement — a move action (or the rest of a flight already under way), one square of
   *  its fly speed per square climbed or dropped, provoking like a step from its square; a hovering (levitating)
   *  creature may come down. Never above the ceiling (engine/altitude.ts). */
  | { type: 'ChangeAltitude'; actorId: CombatantId; altitude: number }
  /** pass69: "Minor Action: You take a minor action and lose a healing surge. Doing so causes your
   *  animal companion to appear in the nearest unoccupied space, with hit points equal to your healing
   *  surge value" (HotFK Animal Companion). `companionId` names which dismissed companion. */
  | { type: 'RecallCompanion'; actorId: CombatantId; companionId: CombatantId }
  /** `draw` (0.8.317 round 2): a potion or elixir card drunk straight off the belt — see `DrinkPotion.draw`. */
  | { type: 'UseItemPower'; actorId: CombatantId; powerId: PowerId; targetIds?: CombatantId[]; draw?: boolean }
  | { type: 'Stabilize'; actorId: CombatantId; targetId: CombatantId }
  /** pass69 (rules fidelity) — RC p.145, the Heal skill's First Aid: a STANDARD action on an adjacent ally,
   *  one Heal check, three printed uses. `stabilize` (DC 15) stops a dying ally's death saves; `secondWind`
   *  (DC 10) lets the ally use its own second wind without spending an action of its own — the ally's once-per-
   *  encounter use and its surge are what pay; `grantSave` (DC 15) gives the ally a saving throw against one
   *  save-ends effect (`effectId` names it; the engine takes the ally's first when it is omitted). A failed
   *  check spends the healer's standard action and does nothing else. `Stabilize` remains as the older, narrower
   *  verb for the same DC 15 use. */
  | { type: 'FirstAid'; actorId: CombatantId; targetId: CombatantId; mode: 'stabilize' | 'secondWind' | 'grantSave'; effectId?: EffectInstanceId }
  | { type: 'EscapeGrab'; actorId: CombatantId; skill: 'acrobatics' | 'athletics' }
  | { type: 'DragAlly'; actorId: CombatantId; targetId: CombatantId; path: Cell[] }
  | { type: 'SkillCheck'; actorId: CombatantId; skill: string; dc?: number; purpose?: string }
  | { type: 'Interrupt'; actorId: CombatantId; decisionId: DecisionId; powerId: PowerId; targetIds?: CombatantId[]; augment?: number; /** 0.8.353 (O-REROLL-C): the damage dice picked (`WindowOption.rerollPick`). */ dice?: number[]; /** Lane E1 (Aegis of Assault): the stand-in card the response's basic attack is made with (`WindowOption.basicWith`). */ basicWith?: PowerId }
  | { type: 'React'; actorId: CombatantId; decisionId: DecisionId; powerId: PowerId; targetIds?: CombatantId[]; /** 0.8.340: the augment tier taken (`WindowOption.augment`). */ augment?: number; /** 0.8.353 (O-REROLL-C): the damage dice picked (`WindowOption.rerollPick`). */ dice?: number[]; /** Lane E1: the stand-in for the response's basic attack (`WindowOption.basicWith`). */ basicWith?: PowerId }
  | { type: 'DeclineReaction'; actorId: CombatantId; decisionId: DecisionId;
      /** 0.8.353 (T-LOE2): on a move's interrupt window (`walkPass`), keep asking this seat for the rest of the move. */
      askAgain?: boolean }
  | { type: 'TakeOA'; actorId: CombatantId; decisionId: DecisionId; /** Schema 64: swing this card in place of the melee basic attack (one of the decision's `options`); absent = the basic attack. */ powerId?: PowerId; /** 0.8.330: at this augment tier — the option's own `augment`. */ augment?: number }
  | { type: 'DeclineOA'; actorId: CombatantId; decisionId: DecisionId }
  /** 0.8.314: `decline` (with no cell) leaves the creature where it stands — legal only when the window said
   *  `canDecline`. */
  | { type: 'ChooseForcedMoveDestination'; actorId: CombatantId; decisionId: DecisionId; cell?: Cell; decline?: boolean;
      /** 0.8.341 (owed: Pitted Flowstone, the slide past an ally, into the fire it means): the squares, in order, the seat
       *  moves the creature through — its own route. Each is a legal step of the forced movement from the one before
       *  (`forcedPathRefusal`), the last is a candidate; `cell`, when given, must be that last square. */
      path?: Cell[] }
  /** Update 1 (S5): the answer to a `moveDestination` window — a candidate cell, or `defer` to take the move after
   *  the attack instead (only when the window said it may). */
  | { type: 'ChooseMoveDestination'; actorId: CombatantId; decisionId: DecisionId; cell?: Cell; defer?: boolean;
      /** 0.8.341: the walk's own route, square by square — each an ordinary step from the one before within the move's
       *  squares (`movePathRefusal`), the last a candidate; `cell`, when given, must be that last square. Not for a teleport. */
      path?: Cell[] }
  /** 0.8.309: the answer to an `areaAnchor` window — the anchor square the mid-line blast falls on, one of the
   *  decision's own `options`. Only the seat the decision was offered to may send it. */
  | { type: 'ChooseAreaAnchor'; actorId: CombatantId; decisionId: DecisionId; cell: Cell }
  | { type: 'KnockOut'; actorId: CombatantId; decisionId: DecisionId; choice: 'kill' | 'unconscious' }
  /** 0.8.318 (Specter of Doubt): `decline` (with no `targetId`) takes none of the candidates — legal only when the
   *  window said `canDecline`; what hangs on the pick is not applied. */
  | { type: 'ChooseTarget'; actorId: CombatantId; decisionId: DecisionId; targetId?: CombatantId; decline?: boolean }
  /** pass69 (GAP-7): answer a `chooseEffect` window. `option` is the branch's `key` from the decision's
   *  `options` (its index as a string). Only the seat the decision was offered to may send it. */
  | { type: 'ChooseEffect'; actorId: CombatantId; decisionId: DecisionId; option: string }
  /** pass69 (the party's short rest): one seat's answer to its `restSurges` window — how many healing surges
   *  to spend on hit points, and whether to spend one MORE to call a dismissed animal companion back. */
  | { type: 'ChooseRestSurges'; actorId: CombatantId; decisionId: DecisionId; surges: number; recall?: boolean }
  | { type: 'ResolveDecision'; actorId: CombatantId | 'host'; decisionId: DecisionId; choice: 'default' }
  | { type: 'RollSave'; actorId: CombatantId; effectId?: EffectInstanceId; decisionId?: DecisionId }
  | { type: 'Retreat'; actorId: CombatantId | 'host' }
  | { type: 'Explore'; actorId: CombatantId; path: Cell[] }
  | { type: 'StartEncounter'; actorId: 'host' }
  | { type: 'Alert'; actorId: 'host'; roomId?: string; combatantIds?: CombatantId[]; by?: CombatantId | null; reason: 'seen' | 'damaged' | 'entered' | 'door' | 'noise' | 'manual' }
  | { type: 'ShortRest'; actorId: 'host' }
  | { type: 'ExtendedRest'; actorId: 'host' }
  | { type: 'Milestone'; actorId: 'host' }
  | { type: 'ApplyEffect'; actorId: 'host' | CombatantId; targetId: CombatantId; effect: Effect; sourceId?: CombatantId | null; label?: string }
  | { type: 'RemoveCondition'; actorId: CombatantId | 'host'; targetId: CombatantId; effectId: EffectInstanceId }
  | { type: 'SetHp'; actorId: 'host'; targetId: CombatantId; hp: number; tempHp?: number }
  /** 0.8.351 (V-TABLE-A): who decides for a creature — the brain ('brain'), the host's hand ('host', a campaign
   *  table's DM) or a player's seat. A host command, so a table run's record replays the hand-offs; a hero (a PC) and
   *  a hero's own creature (an owned companion) never change hands this way. */
  | { type: 'SetController'; actorId: 'host'; targetId: CombatantId; controller: Controller }
  /** 0.8.351 (F-MISC): the table's standing misc modifier on a creature's defences — each key given REPLACES
   *  that defence's number (0 clears it; keys left out keep theirs). The host (the DM) on any creature; a seat on its own
   *  creature or one it controls. No action, any phase; a "misc" term in the defence from then on (`defenseWithTerms`). */
  | { type: 'SetMiscDefense'; actorId: 'host' | CombatantId; targetId: CombatantId; misc: Partial<Record<DefenseKey, number>> }
  /** Host hands a consumable to a combatant (room-clear potions, loot). */
  | { type: 'GrantItem'; actorId: 'host'; targetId: CombatantId; consumable: NonNullable<Combatant['consumables']>[number] }
  | { type: 'AddCombatant'; actorId: 'host'; setup: CombatantSetup }
  | { type: 'RemoveCombatant'; actorId: 'host'; combatantId: CombatantId; reason?: string }
  /** 0.8.351 (V-TABLE-B, plan decision 26): a campaign table's creature leaves the floor the fight is on (`away`: the
   *  floor it went to) or comes onto it (`away: null` with the square it arrives on). Host only. */
  | { type: 'SetAway'; actorId: 'host'; targetId: CombatantId; away: number | null; pos?: Position }
  /** 0.8.366 (lane A, engine/handPlace.ts): a creature put on a square BY HAND — the DM's hand on the board at a campaign
   *  table (any creature, any time), or a seat's own creature off its turn where the table allows it. Not movement: no
   *  action, no provoke, no move trigger. */
  | { type: 'Place'; actorId: 'host' | CombatantId; targetId: CombatantId; pos: Position }
  /** 0.8.351 (V-TABLE-B): the DM switches the table to another floor and the fight goes with it — the battlefield is that
   *  floor's, the creatures on it arrive at their squares, every other creature is away. Host only. */
  | { type: 'SwitchFloor'; actorId: 'host'; floor: number; battlefield: Battlefield; arrive: Array<{ id: CombatantId; pos: Position }>; away: CombatantId[] }
  /** 0.8.353 (V-CTABLE2): a table condition carried into a run as the engine's own rule where the board allows it — a
   *  grab held by its recorded grabber, a creature hidden from the enemies it could hide from (engine/tableCarry.ts);
   *  otherwise the NOTED chip. Host only. */
  | { type: 'TableCarry'; actorId: 'host'; targetId: CombatantId; carry: 'grabbed' | 'hidden'; byId?: CombatantId; duration?: DurationShorthand; label?: string }
  | { type: 'RollInitiative'; actorId: 'host'; combatantIds?: CombatantId[] }
  | { type: 'SpringTrap'; actorId: 'host'; objectId: ObjectId; targetIds?: CombatantId[] }
  | { type: 'DisarmTrap'; actorId: CombatantId; objectId: ObjectId }
  /** 0.8.351 (lane O-GEN): use a delve objective (an altar, a captive's chains, a strongbox, a lever) while exploring — engine/objectives.ts. */
  | { type: 'UseObject'; actorId: CombatantId; objectId: ObjectId }
  /** 0.8.353 (T-LOOT; Nov 6 decision 2): the host puts what the party found on the run's loot list (engine/loot.ts) —
   *  the objective's treasure, a room's chest. Once per `source.key`. Host only; any phase. */
  | { type: 'AddLoot'; actorId: 'host'; source: LootSource; items: LootFind[] }
  /** 0.8.353 (T-LOOT): a party seat hands a found item to a hero (its delve inventory for the rest of the run) — worn at
   *  once when `equip` says so (the seat's client derives `equip` through the sheet's own math, engine/loot.ts). Out of a
   *  fight only. */
  | { type: 'GiveLoot'; actorId: CombatantId; lootId: string; toId: CombatantId; equip?: LootEquip | null }
  /** 0.8.353 (T-LOOT): the hero holding a found item puts it on (`equip`) — or, with `equip: null`, takes it off. */
  | { type: 'EquipLoot'; actorId: CombatantId; lootId: string; equip: LootEquip | null }
  /** 0.8.353 (T-LOOT): the hero holding a found item says its owner kept it on the saved character (the owner's own
   *  client wrote the character first — the engine only records it, for the run's summary). Any phase. */
  | { type: 'KeepLoot'; actorId: CombatantId; lootId: string }
  | { type: 'AttackObject'; actorId: CombatantId; powerId: PowerId; objectId: ObjectId }
  | { type: 'EndEncounter'; actorId: 'host'; outcome: 'victory' | 'wipe' | 'retreat' | 'manual' };

export type CommandType = Command['type'];

// ── Loot (0.8.353, T-LOOT; Nov 6 decision 2) ─────────────────────────────

/** Where a find came from. `key` is the find's identity on the list ('objective', 'room-1', …): one AddLoot per key. */
export interface LootSource { kind: 'objective' | 'room' | 'side' | 'secret' | 'other'; key: string; label: string }

/** One thing found, as the host lists it. A compendium item carries its ids (the Keep on sheet button adds that entry);
 *  a coin find carries `gp` and no ids. */
export interface LootFind {
  name: string;
  /** The compendium entry (UUID) and its internal id (ID_FMP_…), when the name resolved to one. */
  entryId?: string | null;
  internalId?: string | null;
  level?: number | null;
  /** The builder slot it is worn in ('waist', 'neck', 'ring', …); absent = nothing the delve puts on (carried). */
  slot?: string | null;
  /** The printed slot / item type, for the list ("Waist Slot Item"). */
  itemType?: string | null;
  note?: string | null;
  gp?: number;
}

/** What wearing a found item changes on a hero — the difference the sheet's own math makes with the item in its slot
 *  (the seat's client derives it: `deriveCharacterSnapshot` before and after). Each number is added to the creature's own. */
export interface LootEquipDelta {
  surgeValue?: number;
  surgesPerDay?: number;
  maxHp?: number;
  speed?: number;
  saveBonus?: number;
  initiative?: number;
  defenses?: Partial<Record<DefenseKey, number>>;
  skills?: Record<string, number>;
}

/** A seat's equip: the slot, the numbers, the item's own power cards (compiled by the same compiler the Start uses),
 *  the hero's cards to put away (the item that slot held, when this one replaces it) and the lines the delve does not apply. */
export interface LootEquip {
  slot: string;
  delta: LootEquipDelta;
  powers?: PowerDef[];
  stowPowerIds?: PowerId[];
  /** What the item does that the delve does not apply mid-run, said once in the log. */
  notes?: string[];
  /** The hero's own item this one replaces in its slot (named in the log; its numbers are in `delta`). */
  replaces?: string | null;
}

export interface LootItem extends LootFind {
  /** 'loot-1', 'loot-2', … in the order found. */
  id: string;
  source: LootSource;
  /** The hero carrying it (its delve inventory); null/absent = still on the list. */
  heldBy?: CombatantId | null;
  /** Worn: what it changed, so taking it off (or handing it on) puts the hero back exactly. */
  equipped?: { slot: string; delta: LootEquipDelta; powerIds: PowerId[]; stowed: PowerInstance[]; notes?: string[]; replaces?: string | null } | null;
  /** The heroes whose owners kept it on the saved character. */
  keptBy?: CombatantId[];
}

/** A seat's read of one find (`PlayerView.loot`). */
export interface LootView {
  id: string;
  name: string;
  source: LootSource;
  entryId?: string | null;
  internalId?: string | null;
  level?: number | null;
  slot?: string | null;
  itemType?: string | null;
  note?: string | null;
  gp?: number;
  heldBy: CombatantId | null;
  equipped: boolean;
  equippedSlot?: string | null;
  notes?: string[];
  replaces?: string | null;
  keptBy: CombatantId[];
}

export type ActionCost = 'standard' | 'move' | 'minor' | 'free' | 'immediate' | 'opportunity' | 'none' | 'actionPoint';

export interface PerTargetPreview {
  targetId: CombatantId;
  attackBonus: number;
  terms: RollTerm[];
  /** `id` is the stable key `AttackOptions.manualOverrides` is keyed by (Session F: toggles never key by label). */
  conditionals: Array<{ id: string; label: string; applies: boolean | 'manual'; reason: string; value: number }>;
  vs: DefenseKey;
  cover: 'none' | 'cover' | 'superior';
  concealment: 'none' | 'partial' | 'total';
  ca: boolean;
  caReasons: string[];
  /** Hidden for enemies in views; present for propose() callers. */
  defenseValue?: number;
  hitOn?: number;
  /** 0.8.353 (O-CONJ-D): a conjuration target — what a blow does to it and about how much this hit deals. */
  conjurationNote?: string;
}

export interface Legality {
  legal: boolean;
  reasons: string[];
  /** Action spent, if legal. */
  cost: { action: ActionCost; squares?: number };
  provokes: Array<{ by: CombatantId; why: 'leavesAdjacent' | 'rangedAdjacent' | 'areaAdjacent' | 'actAdjacent'; atStep?: number }>;
  preview?: {
    pathCosts?: Array<{ cell: Cell; cost: number; difficult?: boolean; hazard?: boolean }>;
    legalTargets?: CombatantId[];
    perTarget?: PerTargetPreview[];
    areaCells?: Cell[];
    needsDoubleMove?: boolean;
    entersHazard?: Cell | null;
    chargePower?: PowerId;
    /** 0.8.305: every card that may be the charge attack from the square the path ends in — the printed
     *  melee basic attack first when it is legal there, then the stand-ins (`Charge.powerId` names one). The seat
     *  chooses; a command that names none takes the first. */
    chargeOptions?: Array<{ powerId: PowerId; label: string }>;
    /** `Hide`: the Stealth DC right now (the highest passive Perception among enemies that see you). */
    stealthDc?: number;
    /** 0.8.317 (round 2): asked with no target picked, what an attack on EACH legal target would provoke when that
     *  differs from `provokes` — a "Melee or Ranged weapon" card held with a thrown weapon is THROWN at a target
     *  beyond its reach (a ranged attack: it provokes from every adjacent enemy) and swung at one within it (no
     *  provoke). Only the targets whose answer differs are listed. */
    provokesByTarget?: Record<CombatantId, Array<{ by: CombatantId; why: 'leavesAdjacent' | 'rangedAdjacent' | 'areaAdjacent' | 'actAdjacent'; atStep?: number }>>;
  };
}

// ── Events (§3.3) ─────────────────────────────────────────────────────────

export interface RollTerm { label: string; value: number; type?: string }

/** 0.8.314 (FbFBvDVxxEyd81zrnLbB): `damageBonus` is the FLAT half of a damage roll — the feat,
 *  item and feature bonuses that were added to the dice and never named anywhere a seat could read. The +1 was
 *  in the total all along ("1d8 → [7] = 7" for 8 damage); with nothing saying so, Two-Weapon Fighting read as
 *  never applying. It carries the same `breakdown` the attack roll's terms use. */
export type RollKind = 'd20' | 'damage' | 'save' | 'death' | 'recharge' | 'initiative' | 'skill' | 'critDice' | 'damageBonus' | 'heal' | 'other';

export type EncounterEventBody =
  | { type: 'CommandExecuted'; command: Command }
  | { type: 'CommandRejected'; command: Command; reasons: string[] }
  | { type: 'PhaseChanged'; from: EncounterPhase; to: EncounterPhase; reason?: string }
  | { type: 'Alerted'; roomId: string | null; combatantIds: CombatantId[]; by: CombatantId | null; reason: string }
  | { type: 'Wary'; roomId: string; reason: string }
  | { type: 'InitiativeRolled'; combatantId: CombatantId; value: number; natural: number; bonus: number }
  | { type: 'OrderSet'; order: CombatantId[] }
  | { type: 'RoundStarted'; round: number }
  | { type: 'TurnStarted'; combatantId: CombatantId; round: number }
  | { type: 'TurnEnded'; combatantId: CombatantId; round: number }
  | { type: 'ActionSpent'; combatantId: CombatantId; action: ActionCost; powerId?: PowerId }
  | { type: 'Moved'; combatantId: CombatantId; from: Position; to: Position; path: Cell[]; mode: MoveMode; provoked: CombatantId[]; squares: number; interrupted?: boolean;
      /** 0.8.348 (F-ALT): the height the move ended at, when it was a flight that climbed or dived (`Move.altitude`). */
      altitude?: number }
  | { type: 'MoveStep'; combatantId: CombatantId; from: Cell; to: Cell; step: number }
  | { type: 'Charged'; combatantId: CombatantId; targetId: CombatantId; path: Cell[] }
  | { type: 'StoodUp'; combatantId: CombatantId }
  | { type: 'AttackDeclared'; attackId: string; attackerId: CombatantId; powerId: PowerId; powerName: string; targetIds: CombatantId[]; kind: AttackKind; vs: DefenseKey; areaCells?: Cell[]; attackNumber?: number;
      /** S10 (D11): the attacker was unseen by the targets' side when it attacked — squares to the nearest target ("from the dark, 10 squares"). */
      fromTheDark?: number }
  | { type: 'ReactionWindow'; decisionId: DecisionId; forId: CombatantId; trigger: TriggerWhen; options: string[] }
  | { type: 'RollMade'; kind: RollKind; combatantId: CombatantId | null; expr: string; breakdown: RollTerm[]; natural?: number; value: number; attackId?: string; label?: string; dice?: number[] }
  | { type: 'AttackResolved'; attackId: string; attackerId: CombatantId; targetId: CombatantId; powerId: PowerId; natural: number; total: number; vsDefense: DefenseKey; defenseValue: number; outcome: 'hit' | 'miss' | 'crit' | 'autoMiss'; ca: boolean; terms: RollTerm[]; defenseTerms: RollTerm[]; rerolled?: boolean }
  | { type: 'DamageApplied'; targetId: CombatantId; sourceId: CombatantId | null; amount: number; /** Damage after mitigation, including temp HP consumed; amount remains normal HP loss. */ damageTaken?:number; damageType: string[]; intake: { initial: number; tempAbsorbed: number; resisted: number; vulnerable: number; halved: number; reduced?:number; immune?: boolean; /** 0.8.367 (lane N, EEFq99od): each change with its REASON ("resist 10 necrotic", "insubstantial", "immune to fire") — the log prints these. Absent on events written before. */ steps?: DamageIntakeReason[] }; hpAfter: number; tempAfter: number; bloodied: boolean; dropped: boolean; attackId?: string; label?: string; killed?: boolean }
  | { type: 'ConditionApplied'; targetId: CombatantId; effectId: EffectInstanceId; kind: ConditionKind; sourceId: CombatantId | null; duration: Duration; label: string; attackId?: string; superseded?: EffectInstanceId | null }
  | { type: 'ConditionEnded'; targetId: CombatantId; effectId: EffectInstanceId; kind: ConditionKind; reason: ConditionEndReason }
  | { type: 'SaveRolled'; combatantId: CombatantId; effectId: EffectInstanceId; kind: ConditionKind; natural: number; total: number; success: boolean; label: string;
      /** Phase 3 ("Catching Yourself"): a save no condition asked for (`rollBareSave`) — how it came out, in the log's
       *  words ("catches itself at the edge" / "falls in"); `label` names what it was made for. */
      outcome?: string }
  | { type: 'OngoingTicked'; combatantId: CombatantId; amount: number; damageType: string; effectId: EffectInstanceId }
  | { type: 'Regenerated'; combatantId: CombatantId; amount: number; hpAfter: number }
  | { type: 'Healed'; targetId: CombatantId; sourceId: CombatantId | null; amount: number; surgeSpent: boolean; tempHp?: number; hpAfter: number; label: string }
  | { type: 'TempHpGranted'; targetId: CombatantId; amount: number; tempAfter: number; label: string }
  | { type: 'SurgeLost'; combatantId: CombatantId; count: number; remaining: number; label: string }
  | { type: 'ForcedMoved'; targetId: CombatantId; sourceId: CombatantId | null; move: ForcedMoveKind; from: Position; to: Position; squares: number; path: Cell[]; intoHazard?: boolean; label: string }
  | { type: 'Fell'; combatantId: CombatantId; squares: number; damage: number }
  | { type: 'OAProvoked'; moverId: CombatantId; byId: CombatantId; why: Legality['provokes'][number]['why']; decisionId?: DecisionId }
  | { type: 'OATaken'; attackerId: CombatantId; targetId: CombatantId; attackId: string }
  | { type: 'OADeclined'; attackerId: CombatantId; targetId: CombatantId }
  | { type: 'MarkApplied'; targetId: CombatantId; byId: CombatantId; feature?: string | null; superseded?: CombatantId | null }
  | { type: 'MarkEnded'; targetId: CombatantId; byId: CombatantId; reason: string }
  | { type: 'MarkPunished'; targetId: CombatantId; byId: CombatantId; feature: string; detail: string }
  | { type: 'DesignationApplied'; targetId: CombatantId; byId: CombatantId; which: 'quarry' | 'curse' | 'oath' | 'shroud'; stacks?: number }
  | { type: 'DesignationDice'; attackerId: CombatantId; targetId: CombatantId; which: string; expr: string; value: number; attackId?: string }
  | { type: 'PowerUsed'; combatantId: CombatantId; powerId: PowerId; powerName: string; targetIds: CombatantId[]; attackId?: string; free?: boolean }
  /** Update 1 (S4, resource.usage): `notExpended` = the use was refunded once the outcome was known
   *  (Reliable, "the power is not expended"); `regained` = a `regainPower` effect handed a spent power back. */
  | { type: 'PowerRecharged'; combatantId: CombatantId; powerId: PowerId; powerName: string; natural?: number; reason: 'roll' | 'bloodied' | 'effect' | 'rest' | 'notExpended' | 'regained' }
  | { type: 'RechargeFailed'; combatantId: CombatantId; powerId: PowerId; powerName: string; natural: number; needed: number }
  | { type: 'PowerExpended'; combatantId: CombatantId; powerId: PowerId; powerName: string }
  | { type: 'ZoneCreated'; zoneId: EffectInstanceId; ownerId: CombatantId; label: string; cells: string[] }
  | { type: 'ZoneMoved'; zoneId: EffectInstanceId; cells: string[] }
  | { type: 'ZoneEntered'; zoneId: EffectInstanceId; combatantId: CombatantId }
  | { type: 'ZoneTicked'; zoneId: EffectInstanceId; combatantId: CombatantId; when: 'start' | 'end' | 'enter' | 'surge' | 'ownerStart' | 'ownerEnd' }
  | { type: 'ZoneEnded'; zoneId: EffectInstanceId; reason: string }
  | { type: 'AuraEntered'; ownerId: CombatantId; auraId: string; combatantId: CombatantId }
  | { type: 'AuraTicked'; ownerId: CombatantId; auraId: string; combatantId: CombatantId; when: 'start' | 'enter' | 'end' | 'surge' }
  | { type: 'Sustained'; combatantId: CombatantId; effectId: EffectInstanceId; label: string }
  | { type: 'Dying'; combatantId: CombatantId }
  | { type: 'DeathSave'; combatantId: CombatantId; natural: number; total: number; result: 'fail' | 'nothing' | 'surge'; failures: number;
      /** 0.8.351 (O-TRAITS, decision 14): a 20 or higher that spent nothing — no healing surge left, or the creature cannot regain hit points. */
      twentyWasted?: 'noSurges' | 'cannotHeal' }
  | { type: 'Died'; combatantId: CombatantId; reason: 'damage' | 'deathSaves' | 'negativeBloodied' | 'coupDeGrace' | 'minion' | 'killedInstead' }
  | { type: 'Stabilized'; combatantId: CombatantId; byId: CombatantId | null }
  | { type: 'Unconscious'; combatantId: CombatantId }
  | { type: 'KnockedOut'; combatantId: CombatantId; byId: CombatantId }
  | { type: 'Bloodied'; combatantId: CombatantId; first: boolean }
  | { type: 'SecondWind'; combatantId: CombatantId; amount: number; hpAfter: number }
  | { type: 'ActionPointSpent'; combatantId: CombatantId; remaining: number }
  | { type: 'TrapRevealed'; objectId: ObjectId; byId: CombatantId | null }
  | { type: 'TrapSprung'; objectId: ObjectId; targetIds: CombatantId[] }
  | { type: 'TrapDisarmed'; objectId: ObjectId; byId: CombatantId; natural: number; total: number; dc: number; success: boolean }
  /** 0.8.351 (lane O-GEN): a delve objective was used (`UseObject`; the object's `data.used` is set). */
  | { type: 'ObjectUsed'; objectId: ObjectId; byId: CombatantId; kind: 'altar' | 'prisoner' | 'chest' | 'lever' }
  /** 0.8.353 (T-LOOT): engine/loot.ts — the run's loot list. */
  | { type: 'LootFound'; source: LootSource; items: LootItem[] }
  | { type: 'LootGiven'; lootId: string; name: string; byId: CombatantId; toId: CombatantId; fromId: CombatantId | null }
  | { type: 'LootEquipped'; lootId: string; name: string; combatantId: CombatantId; slot: string; delta: LootEquipDelta; powerIds: PowerId[]; stowedPowerIds: PowerId[]; notes?: string[] }
  | { type: 'LootUnequipped'; lootId: string; name: string; combatantId: CombatantId }
  | { type: 'LootKept'; lootId: string; name: string; byId: CombatantId }
  | { type: 'DoorOpened'; doorId: ObjectId; byId: CombatantId | null }
  /** S10 (D1): the last room a ward waited on has cleared; the door opens like any other now. */
  | { type: 'DoorWardLifted'; doorId: ObjectId; rooms: string[] }
  | { type: 'DoorClosed'; doorId: ObjectId; byId: CombatantId | null }
  | { type: 'LockPicked'; doorId: ObjectId; byId: CombatantId; success: boolean; natural: number; total: number; dc: number }
  | { type: 'DoorForced'; doorId: ObjectId; byId: CombatantId; success: boolean; natural: number; total: number; dc: number }
  | { type: 'SecretFound'; objectId: ObjectId; byId: CombatantId }
  | { type: 'SkillChecked'; combatantId: CombatantId; skill: string; natural: number; total: number; dc: number | null; success: boolean | null; purpose?: string }
  | { type: 'ObjectDamaged'; objectId: ObjectId; amount: number; hpAfter: number; destroyed: boolean }
  | { type: 'Rested'; kind: 'short' | 'extended' }
  | { type: 'Milestone'; count: number }
  | { type: 'Delayed'; combatantId: CombatantId; /** 0.8.342: the creature it comes back after (`Delay.afterId`). */ afterId?: CombatantId }
  | { type: 'Readied'; combatantId: CombatantId; trigger: string; powerId: PowerId }
  | { type: 'ReadiedTriggered'; combatantId: CombatantId; powerId: PowerId }
  | { type: 'TotalDefense'; combatantId: CombatantId }
  | { type: 'AidedAnother'; combatantId: CombatantId; allyId: CombatantId; mode: 'attack' | 'defense'; success: boolean; natural: number }
  | { type: 'GrabEscaped'; combatantId: CombatantId; fromId: CombatantId; skill: string; natural: number; total: number; dc: number; success: boolean }
  | { type: 'Grabbed'; targetId: CombatantId; byId: CombatantId }
  | { type: 'GrabReleased'; targetId: CombatantId; byId: CombatantId; reason: string }
  | { type: 'Teleported'; combatantId: CombatantId; from: Position; to: Position }
  | { type: 'Shifted'; combatantId: CombatantId; from: Position; to: Position; squares: number }
  | { type: 'Summoned'; ownerId: CombatantId; combatantId: CombatantId; label: string }
  | { type: 'Conjured'; ownerId: CombatantId; conjurationId: EffectInstanceId; label: string; cells: string[] }
  | { type: 'ConjurationEnded'; conjurationId: EffectInstanceId; reason: string }
  /** S7: the owner moved its conjuration; a summon acted on its Intrinsic Nature (no command this turn); a summon
   *  dropped to 0 and its summoner paid the surge (or the hit points). */
  | { type: 'ConjurationMoved'; conjurationId: EffectInstanceId; byId: CombatantId; cells: string[]; cost: 'move' | 'free' | 'minor' }
  | { type: 'IntrinsicNature'; combatantId: CombatantId; ownerId: CombatantId; label: string }
  | { type: 'SummonDestroyed'; combatantId: CombatantId; ownerId: CombatantId; label: string; surgeLost: boolean; hpLost: number }
  /** pass69: the recall that brings a dismissed animal companion back
   *  (HotFK Animal Companion; the departure itself is `CombatantRemoved`). */
  | { type: 'CompanionRecalled'; combatantId: CombatantId; ownerId: CombatantId; label: string; hpAfter: number; surgeLost: boolean; via: 'minor' | 'rest' }
  /** 0.8.331 (tkcI0L0puFQabJEx7g7t #1): `form` — the SHAPE, stamped when it is not a stance (a rage, an aspect,
   *  a form: Wild Shape's beast form is no stance, and the log no longer calls it one). */
  | { type: 'StanceEntered'; combatantId: CombatantId; label: string; replaced?: string | null; form?: 'rage' | 'aspect' | 'form' }
  /** S6: a stance, rage, aspect or form ended — by another of its shape, the owner's own choice, unconsciousness,
   *  its printed cap or the encounter's end. */
  | { type: 'StanceEnded'; combatantId: CombatantId; label: string; reason: ConditionEndReason; form?: 'rage' | 'aspect' | 'form' }
  /** S6 (stance.aura): an aura granted by an effect is up / is gone. */
  | { type: 'AuraActivated'; ownerId: CombatantId; auraId: string; label: string; radius: number }
  | { type: 'AuraEnded'; ownerId: CombatantId; auraId: string; label: string; reason: ConditionEndReason }
  /** S6 (condition.custom): a restriction stopped an act — the panel's and the log's reason. */
  | { type: 'RestrictionRefused'; combatantId: CombatantId; what: Restriction; label: string; act: string }
  | { type: 'CombatantAdded'; combatantId: CombatantId; name: string; side: Side }
  | { type: 'CombatantRemoved'; combatantId: CombatantId; reason: string }
  /** 0.8.351 (V-TABLE-B): a creature left the floor the fight is on (`floor` = where it went) or came back onto it. */
  | { type: 'CombatantAway'; combatantId: CombatantId; floor: number }
  | { type: 'CombatantReturned'; combatantId: CombatantId; floor: number; pos: Position }
  /** 0.8.366 (lane A): `Place` — put on a square by hand (`by`: the DM's host, or the creature's own seat). */
  | { type: 'PlacedByHand'; combatantId: CombatantId; from: Position; to: Position; by: 'host' | 'seat' }
  /** 0.8.351 (V-TABLE-B): the fight moved to another floor of the table's map. */
  | { type: 'FloorSwitched'; from: number; floor: number; arrived: CombatantId[]; away: CombatantId[] }
  | { type: 'RoomCleared'; roomId: string | null; xp: number; combatantIds: CombatantId[] }
  | { type: 'EncounterCleared'; xp: number }
  | { type: 'EncounterEnded'; outcome: 'victory' | 'wipe' | 'retreat' | 'manual' }
  | { type: 'Retreated'; byId: CombatantId | null }
  | { type: 'Surprise'; surprisedIds: CombatantId[]; surprisingSide: Side }
  | { type: 'ExplorationTick'; ticks: number; combatantId: CombatantId }
  /** `how: 'attacked'` (S10, D11): the creature gave itself away by attacking from a square nobody had seen. */
  | { type: 'Seen'; combatantId: CombatantId; bySide: Side; byId: CombatantId | null; how?: 'attacked' }
  | { type: 'TriggerFired'; ownerId: CombatantId; label: string; when: TriggerWhen; againstId?: CombatantId | null; attackId?: string }
  | { type: 'InterruptResolved'; decisionId: DecisionId; combatantId: CombatantId; effect: NonNullable<TriggerDef['interruptEffect']>; attackId?: string }
  | { type: 'DecisionOpened'; decision: Decision }
  | { type: 'DecisionResolved'; decisionId: DecisionId; kind: Decision['kind']; choice: string; byTimeout?: boolean }
  | { type: 'CoupDeGrace'; attackerId: CombatantId; targetId: CombatantId; attackId: string }
  | { type: 'PotionUsed'; combatantId: CombatantId; targetId: CombatantId; name: string; hpAfter: number }
  | { type: 'HazardEntered'; combatantId: CombatantId; cell: Cell; forced: boolean }
  | { type: 'Hidden'; combatantId: CombatantId }
  /** Session E verbs. */
  | { type: 'Jumped'; combatantId: CombatantId; squares: number; distance: number; natural: number; total: number; cleared: boolean; runningStart: boolean }
  | { type: 'ConjurationDamaged'; conjurationId: EffectInstanceId; amount: number; hpAfter: number; destroyed: boolean;
      /** 0.8.353 (T-WALLS2): the square of a per-square wall the blow landed on, and whether that square fell (a gap). */
      cell?: string; squareDestroyed?: boolean }
  | { type: 'AttackRedirected'; attackId: string; fromId: CombatantId; toId: CombatantId; byId: CombatantId }
  /** RC p.236: a pre-attack interrupt invalidated the swing (the target left reach, range or line of sight); the action stays spent. */
  | { type: 'AttackLost'; attackId: string; attackerId: CombatantId; targetId: CombatantId; powerId: string; reason: string }
  /** Update 1 (S1): the attack is waiting on a seat's window at this stage; it resumes when every listed decision is answered. */
  | { type: 'AttackPaused'; attackId: string; attackerId: CombatantId; targetId: CombatantId | null; stage: 'before' | 'declare' | 'pre' | 'roll' | 'hit' | 'onHit' | 'reaction' | 'effect'; decisionIds: DecisionId[] }
  | { type: 'AttackResumed'; attackId: string; attackerId: CombatantId; stage: 'before' | 'declare' | 'pre' | 'roll' | 'hit' | 'onHit' | 'reaction' | 'effect' }
  | { type: 'Revealed'; combatantId: CombatantId; reason: string }
  | { type: 'StalemateEscalation'; count: number }
  | { type: 'NotAutomated'; combatantId: CombatantId | null; powerId?: PowerId; text: string; where: 'hit' | 'miss' | 'effect' | 'trigger' | 'trait' | 'aura' | 'zone' | 'command' }
  /** 0.8.351 (F-MISC): the table set (or cleared — `misc` empty) a creature's standing misc defence numbers; `byId` null = the DM. */
  | { type: 'MiscDefenseSet'; targetId: CombatantId; byId: CombatantId | null; misc: Partial<Record<DefenseKey, number>> }
  | { type: 'Note'; text: string; tone?: 'info' | 'warn' | 'good' | 'bad' };

export type ConditionEndReason = 'save' | 'expired' | 'removed' | 'sourceDown' | 'encounterEnd' | 'superseded' | 'stoodUp' | 'escaped' | 'notSustained' | 'rest' | 'stabilized' | 'healed' | 'grabberMoved' | 'actionRecovery' | 'effect' | 'moved'
  /** S6: an `untilEvent` clock's event happened (`event`); the owner ended it by the `EndEffect` command (`ended`);
   *  a `while` clock's state stopped holding (`stateEnded`); the stance the effect rode ended (`stanceEnded`);
   *  the creature left the zone or aura (`leftZone`). */
  | 'event' | 'ended' | 'stateEnded' | 'stanceEnded' | 'leftZone'
  /** 0.8.351 (O-REROLL-A): a granted trigger was used up (`spent`) or let go by its holder (`passed` — a next-roll grant). */
  | 'spent' | 'passed';

export interface EncounterEvent {
  seq: number;
  /** Correlation id: every event caused by one command shares it. */
  cmd: number;
  round: number;
  turnId: CombatantId | null;
  body: EncounterEventBody;
}

export type EncounterEventType = EncounterEventBody['type'];

// ── State ─────────────────────────────────────────────────────────────────

export type EncounterPhase = 'setup' | 'exploration' | 'surprise' | 'combat' | 'cleared' | 'ended';

export interface EncounterOptions {
  /** 'delve' = Proving Grounds (auto saves/death saves/recharge, KO = kill,
   *  no undo). 'table' = DM mode (prompts where the DM should click). */
  mode: 'delve' | 'table';
  houseRules?: { resistAllStacks?: boolean; diagonals15?: boolean };
  /** Auto-resolve saves/death saves/recharge (delve default true). */
  autoRolls?: { saves?: boolean; deathSaves?: boolean; recharge?: boolean; initiative?: boolean };
  /** Knock-out policy for monsters dropped by melee: 'kill' | 'ask'. */
  knockOutPolicy?: 'kill' | 'ask';
  /** Reaction window for players (ms); 0 = brain-only instant. */
  reactionWindowMs?: number;
  /** Delve: exploration phase enabled. Table: combat from the start. */
  exploration?: boolean;
  /** 0.8.353 (lane O-GEN2; WHPqRE6JY5tX1MzHbTER — "I would like a chance to finish the 3rd room"): with
   *  exploration on, a fight whose end leaves no unalerted enemy goes back to exploring instead of ending the encounter —
   *  the host ends it (`EndEncounter`, the delve's "Finish the delve"). Set by the delve's Start from 0.8.353; a record
   *  without it ends as before. */
  holdOpenAfterFinale?: boolean;
  /** Max rounds guard for sims. */
  maxRounds?: number;
  /** Sudden-death stalemate escalation (rounds without damage). */
  stalemateRounds?: number;
  /** Players' reactions/OAs resolve automatically (delve default: OAs
   *  auto-take, reactions auto-decline unless the trigger is `auto`). */
  autoPlayerReactions?: boolean;
  /** End the encounter as a wipe when no party member is conscious (the
   *  delve host sets this; RAW tables keep rolling death saves). */
  autoWipe?: boolean;
  /** Session E doctrine: may the brain's monsters declare a coup de grace on a downed hero? Off at
   *  Adventurer/Veteran (they turn to standing targets; a dying hero is left to their saves), on at Legend. */
  monstersCoupDeGrace?: boolean;
}

/**
 * A monster's paid death response ("Trigger: the zombie drops to 0 hit points"), queued while its death is booked and
 * made once the damage that dropped it has finished (attack.ts `drainDeathResponses`). 0.8.330 (Death Chomp, Dying
 * Shriek, Savage Demise — the most-hit monster lines in real-play telemetry): the queue carries every shape the
 * engine makes for a creature that has dropped, not only a close-burst attack.
 */
export interface PendingDeathResponse {
  ownerId: CombatantId;
  /** The power the response uses: its attack (`then.power`), or for an effect-only response the card itself, so the
   *  card's own area picks who the Effect line reaches ("Close burst 1 (enemies in the burst). Each target takes…"). */
  power?: PowerDef;
  triggeringId: CombatantId | null;
  /** 0.8.330: an effect-only response with no card of its own to use — its effects, applied with the owner as actor. */
  effects?: Effect[];
  /** 0.8.330: the response's own name, for the log. */
  label?: string;
  /** 0.8.330 (Savage Demise): "the orc takes a standard action" — the engine makes the owner's basic attack. */
  standardAction?: true;
  /** 0.8.330: a no-action response (Dead Blood) — made whatever holds its owner, stunned or not. */
  noAction?: true;
}

/**
 * Update 2 (Track G, G-a): what an attack was made with — kept by attack id for the events that happen BECAUSE of the
 * attack and after its swing: the push it deals, the creature it drops, the bloodying. Those events carried only the
 * attack's id, so "you push an enemy WITH A PRIMAL ATTACK POWER" or "you drop an enemy WITH AN INVOKER ATTACK POWER"
 * had nothing to be judged against.
 */
/** Update 2 (Track G, G-b): the striker features whose extra damage rides a hit. */
export type StrikerFeature = 'sneakAttack' | 'curse' | 'quarry' | 'shroud';

export interface AttackFacts {
  attackKind: AttackKind | null;
  powerId: PowerId;
  powerName: string;
  keywords: string[];
  powerClass: string | null;
  usage: string | null;
  weaponGroups: string[];
  weaponName?: string;
  weaponAttack: boolean;
  isBasic: 'melee' | 'ranged' | null;
  weaponTwoHanded?: boolean;
  opportunity?: boolean;
  weaponEnchantment?: string;
  /** 0.8.358 (Track G, G-j): the feature whose response this attack is ('combatChallenge': the melee basic attack
   *  a fighter's Combat Challenge answers a marked enemy's shift or attack with) — `filter.attackVia`,
   *  `Predicate 'attackVia'`. An opportunity attack is `opportunity`, as before. */
  viaFeature?: string;
  /** 0.8.358 (Track G, G-j): the creature whose power GRANTED this attack to the one making it (Commander's Strike:
   *  the warlord), and that power's class — "whenever you grant an ally an attack by using a warlord power". */
  grantedBy?: CombatantId;
  grantClass?: string | null;
}

export interface EncounterState {
  /** Update 2 (Track G, G-a): the last attacks' facts, newest last (`engine/attackFacts.ts`; a short ring — a push
   *  whose square the seat picks is resolved in a later command, so this lives in the state, not in one command). */
  attackFacts?: Array<AttackFacts & { id: string }>;
  /** 0.8.348 (D-WEAPONS): a damage-typing table's roll, made when the damage it types was rolled — keyed
   *  `<attackId>:<targetId>:<hit|miss>` — and read again by the table itself (`engine/typingTable.ts`). */
  typingRolls?: Record<string, number>;
  version: number;
  schema: number;
  seed: number;
  /** Every die result in order (replay input). */
  rngLog: number[];
  phase: EncounterPhase;
  round: number;
  turnIndex: number;
  order: CombatantId[];
  /** Initiative values for display / re-insertion. */
  initiative: Record<CombatantId, number>;
  explorationTicks: number;
  combatants: Record<CombatantId, Combatant>;
  objects: Record<ObjectId, EncounterObject>;
  zones: Zone[];
  conjurations: Conjuration[];
  battlefield: Battlefield;
  pendingDecisions: Decision[];
  /** Command in progress that a decision suspended (a Move mid-path, an
   *  Attack awaiting an interrupt). Resumed when the decision resolves. */
  suspended: SuspendedCommand | null;
  /** Paid terminal responses waiting for the current damage packet to finish. */
  /** Keeps encounter cleanup behind the terminal response AND its outer command. */
  deathResponsePending?: true;
  pendingDeathResponses?: PendingDeathResponse[];
  /** 0.8.315: interrupt clauses parked for "after the attack is resolved" (`Effect { kind: 'afterTriggeringAttack' }`).
   *  Queued by `executeTrigger` when the response's own effects carry the wrapper, drained by the attack
   *  pipeline once the triggering swing has resolved. It lives on the state because the swing in between can
   *  pause on a seat's window; anything still queued when the use ends runs there, so nothing leaks. */
  /** 0.8.353 (O-LEADERS2): a start-of-encounter answer a seat gave after the fight's first turn began moved an initiative, and
   *  the order for the rest of that round could not take the creature's new place: the full order is sorted again when this
   *  round ends (`engine/leaderUses1106.ts`). Cleared once done. */
  resortOrderAtRound?: number;
  /** 0.8.353 (O-LEADERS2): set only while a seat's late answer to the initiative roll is being made (an initiative reroll
   *  is allowed then); never left set between commands. */
  lateInitiativeAnswer?: boolean;
  pendingAfterAttack?: Array<{ attackId: string; ownerId: CombatantId; targetId: CombatantId | null; triggeringId: CombatantId | null; label: string; text?: string; effects: Effect[]; optional?: boolean;
    /** 0.8.353 (O-CONJ-D): run once the whole use is over (a seat's "one target" pick among every enemy hit), not per swing. */
    atEnd?: boolean;
    /** 0.8.317 (round 2, review): a READIED action set off in the middle of this attack (a hit rider pushed the
     *  creature it was waiting for). It is taken once the swing has resolved, with the attack parked behind it if it
     *  opens a window, and the readier then moves in the order to just before `anchorId`. */
    readied?: { powerId: PowerId; subjectId: CombatantId; targetIds?: CombatantId[]; anchorId: CombatantId } }>;
  /** 0.8.318 (Combat Agility): cards taken in an opportunity-attack window that resolve "after the triggering enemy
   *  completes the action" (`TriggerDef.afterTriggeringAction`). Queued when the window is answered, made by
   *  `drainAfterActions` once the command that carried the action has finished with nothing suspended. */
  pendingAfterAction?: Array<{ ownerId: CombatantId; powerId: PowerId; triggeringId: CombatantId; label: string }>;
  history: {
    thisEncounter: { attacks: number; damage: number; roomsCleared: string[]; surgesSpent: number; knockouts: number; lastDamageRound: number };
    stalemateEscalations: number;
  };
  options: EncounterOptions;
  lastSeq: number;
  lastCmd: number;
  outcome: 'victory' | 'wipe' | 'retreat' | 'manual' | null;
  /** Encounter-scoped id counter (deterministic ids for effects/decisions). */
  idCounter: number;
  delayed: CombatantId[];
  milestones: number;
  /** 0.8.353 (T-LOOT): what the party found this run, in the order found (engine/loot.ts). Absent = nothing yet. */
  loot?: LootItem[];
  /** Turn-start pipeline position for the active combatant (so decisions
   *  opened mid-pipeline resume correctly). */
  turnStage?: 'start' | 'acting' | 'end' | null;
}

export type SuspendedCommand =
  | { kind: 'move'; command: Extract<Command, { type: 'Move' | 'Charge' | 'Explore' | 'DragAlly' }>; stepIndex: number; spent: number; decisionId: DecisionId; /** S1: takers already answered at this step (an OA that paused the move). */ data?: Record<string, unknown> }
  /** Update 1 (S1): a power use paused at one of the roll reveal's stages. `data.frame` is the resumable attack
   *  frame (engine/attack.ts `AttackFrame`); every window opened at the stage is in `decisionIds`, and the use resumes
   *  when the last of them is answered. `parent` is the suspension of the flow this use ran inside (a Move whose
   *  opportunity attack paused, a power whose ranged provoke paused) and is restored when this one completes. */
  | { kind: 'attack'; attackId: string; command: Command; stage: 'before' | 'declare' | 'pre' | 'roll' | 'hit' | 'onHit' | 'reaction' | 'effect'; decisionId: DecisionId; decisionIds: DecisionId[]; data?: Record<string, unknown>; parent?: SuspendedCommand }
  | { kind: 'turnStart'; combatantId: CombatantId; decisionId: DecisionId; stage: string }
  /** 0.8.330 (Heroic Effort's saving-throw half): an END-OF-TURN saving throw that failed, parked while the saver's seat
   *  answers the window that can add to it ("+4 racial bonus to … the saving throw"). `natural` / `total` are the roll
   *  as made; `added` is what the answered window adds; `consume` the one-use save modifiers the roll spent; `queue`
   *  the end-of-turn saves still owed (the saver's rest of the snapshot, then the companions sharing the turn), after
   *  which `turnOwnerId`'s end of turn goes on from its expiry step. Plain data, so a reload mid-window restores it. */
  | { kind: 'save'; decisionId: DecisionId; decisionIds: DecisionId[]; turnOwnerId: CombatantId; saverId: CombatantId; effectId: EffectInstanceId;
      natural: number; total: number; added?: number; addedBy?: string; consume: EffectInstanceId[]; queue: Array<{ id: CombatantId; ids?: EffectInstanceId[] }>;
      /** 0.8.330 (lane pn-damage-interrupts): an answer rerolls the save, with `bonus` on the new die (Tymora's Luck). */
      reroll?: { bonus: number; by: string };
      /** 0.8.330: an answer makes the save succeed (Body over Mind); `as20` — a natural 20 (Hope Beyond Death). */
      succeed?: { by: string; as20?: boolean };
      /** 0.8.330: the parked save is the saver's DEATH saving throw (`effectId` unused); the end of turn goes on after it. */
      death?: boolean;
      /** 0.8.330 (review fixes 2): every answer the seats gave — what part it plays and what it cost — so the save settles
       *  in one order and an answer that changed nothing is handed back (`settleSave`). */
      spends?: RollAnswerSpend[] }
  | { kind: 'trigger'; decisionId: DecisionId; data?: Record<string, unknown> }
  /** pass69 (the party's short rest): the rest itself, parked while the party answers. Every seat's window is
   *  in `decisionIds` and the rest completes when the last of them is answered or defaulted; `answers` is what
   *  each seat said, in the order it was given. Plain data, so a reload mid-rest restores the prompt. */
  | { kind: 'rest'; decisionIds: DecisionId[]; answers: RestAnswer[] }
  /** 0.8.353 (O-REROLL-D — `engine/checkWindow.ts`): a skill check a COMMAND rolled (a lock, a trap, the challenge, a
   *  feint, Stabilize, First Aid, an escape, Hide) that failed, parked while the seats answer the rerolls that could turn
   *  it — the same `reaction` windows the attack and save rerolls use. `command` is the command that rolled it; once the
   *  last window is answered or lapses, the check is rolled again if an answer was made (`reroll`, the first one), and the
   *  command's rest runs with the check as it then stands (`settleCheckCommand`). Plain data, so a reload restores it. */
  | { kind: 'check'; decisionId: DecisionId; decisionIds: DecisionId[]; actorId: CombatantId; command: Command; skill: string; purpose?: string;
      natural: number; bonus: number; dc: number; reroll?: { keep: 'second' | 'higher'; bonus?: number; rolls?: number; dazedOnDoubles?: boolean; by: string } };

/** 0.8.330 (review fixes 2): what a trigger that answered a roll paid — the card's use (`spentUse`), the immediate or
 *  opportunity action, its fired-record (`key`) — kept so the answer can be handed back when it changed nothing
 *  (`refundAnsweredResponse`). The same shape as `areaAnchor.pendingUse.refund`. */
export interface AnswerRefund { key: string; label: string; expendedPowerId?: PowerId; immediateUsedRound: number | null; oa: string[];
  /** 0.8.351 (O-REROLL-A): the grant the answer spent (`TriggerDef.grantId`), handed back with it. */
  grant?: { holderId: CombatantId; id: EffectInstanceId };
  spentUse?: { kind: 'expended' | 'use' | 'pool'; pool?: string; amount?: number; itemDaily?: boolean } }

/** 0.8.330 (review fixes 2): one answer to a failed roll — a bonus (`add`), the reroll, the success, or one more of a
 *  kind the roll takes only once (`extra`: a second reroll) — with its owner and what it cost (absent when its other
 *  effects have landed and it cannot be handed back). */
export interface RollAnswerSpend { part: 'add' | 'reroll' | 'succeed' | 'extra'; ownerId: CombatantId; refund?: AnswerRefund }

/** pass69: one seat's `restSurges` answer, kept on the parked rest until every seat has answered. */
export interface RestAnswer { id: CombatantId; surges: number; recall: boolean }

// ── Setup ─────────────────────────────────────────────────────────────────

export interface CombatantSetupBase {
  id: CombatantId;
  /** 0.8.353 (O-REROLL-C — Bowstring of Accuracy: "while you have a drow or eladrin ally"): a hero's race, from the sheet. */
  race?: string;
  name: string;
  side: Side;
  controller: Controller;
  pos: Position;
  roomId?: string | null;
  hidden?: boolean;
  alerted?: boolean;
  reach?: number;
  /** 0.8.351 (V-TABLE-B, plan decision 26): seated AWAY on this floor of a campaign table's map — in the roster, off the
   *  board, until `SetAway` / `SwitchFloor` brings it onto the floor the fight is on (`CombatantStatus.away`). */
  away?: number | null;
  /** 0.8.367 (lane C follow-up): squares above the ground it sits down at (`Combatant.altitude`) — a campaign table's
   *  by-hand Fly height carried into the fight the table runs. Absent or 0 = on the ground. From then on the engine's
   *  altitude rules hold it up or let it fall (engine/altitude.ts). */
  altitude?: number;
}

export interface PcSetup extends CombatantSetupBase {
  kind: 'pc' | 'companion';
  characterId?: string | null;
  /** S7 (summon.spiritCompanion): the creatures the sheet OWNS, seated beside the hero at Start — the ranger's beast
   *  companion, the sentinel's animal companion (a `MonsterSetup` with `ownerId` this hero and `companion.acts
   *  'ownersTurn'`, built by heroSetup from the Companion power's stat fields). The engine adds them with the hero. */
  companions?: MonsterSetup[];
  /** S7: what the hero's spirit companion carries when conjured — the Companion Spirit's Spirit Boon as an aura
   *  ("Any ally adjacent to your spirit companion gains a bonus to damage rolls against bloodied enemies equal to
   *  your Intelligence modifier" → radius 1, `whileInside` a modifier for allies). */
  companionAuras?: AuraDef[];
  /** S7: standing modifiers the hero's owned creatures carry ("Your beast companion gains a +2 bonus to saving
   *  throws" — a feat about the beast). */
  companionModifiers?: Modifier[];
  level: number;
  role?: 'striker' | 'defender' | 'leader' | 'controller' | null;
  className?: string | null;
  size?: CreatureSize;
  maxHp: number;
  hp?: number;
  tempHp?: number;
  surges: number;
  surgesUsed?: number;
  surgeValue: number;
  speed: number;
  speeds?: Speeds;
  abilities: Record<AbilityKey, number>;
  defenses: Record<DefenseKey, number>;
  /** 0.8.318: the defenses were derived by the builder from this same loadout, so they already carry the loadout's
   *  standing weapon properties (a Defensive weapon's +1 AC). `weaponPropertyModifiers` is then not added on top. */
  defensesIncludeLoadout?: boolean;
  /** Fully derived defense bases for beast form; omitted for characters without that profile. */
  beastFormDefenses?: Record<DefenseKey, number>;
  saveBonus?: number;
  initiativeBonus?: number;
  skills?: Record<string, number>;
  /** 0.8.351 (O-FLIGHT): the skills the sheet is trained in (`Combatant.trainedSkills`). */
  trainedSkills?: string[];
  perception?: number;
  resist?: StandingResist[];
  vulnerable?: Array<{ type: string; value: number }>;
  immune?: string[];
  actionPoints?: number;
  /** Compiled powers (client-side from the sheet). */
  powers: PowerDef[];
  /** Features, traits, feats and item properties as triggers + modifiers (compileFeature.ts, featureOverrides.ts). */
  triggers?: TriggerDef[];
  features?: string[];
  /** 0.8.295 (schema 64): the feats' basic-attack stand-ins (compileFeature → `Passives.basicStandIns`). */
  basicStandIns?: BasicStandIn[];
  /** Staff Expertise and its family (compileFeature → `Passives.noProvokeAttacks`). */
  noProvokeAttacks?: NoProvokeAttack[];
  /** 0.8.332: Polearm Momentum (compileFeature → `Passives.forcedMoveProne`). */
  forcedMoveProne?: ForcedMoveProne[];
  modifiers?: Modifier[];
  weapon?: WeaponInfo | null;
  offHand?: WeaponInfo | null;
  implement?: WeaponInfo | null;
  /** 0.8.318: the die a [W] rolls while the main hand holds no weapon — an unarmed attack's 1d4 (1d6 Large, a feature's
   *  own die, a monk's strike 1d8). Absent keeps the engine's old 1d8 guess, so a saved setup replays unchanged. */
  unarmedDie?: string;
  /** 0.8.351 (O-TRAITS — Bladed Stalker): unarmed attacks have the high crit property (`Combatant.unarmedHighCrit`). */
  unarmedHighCrit?: boolean;
  /** 0.8.353 (O-GEAR2): unarmed attacks have the brutal N property ("Your unarmed attack gains the brutal 1 property") —
   *  the empty hand's weapon dice reroll results of N or lower. The setup's own number (absent: none). */
  unarmedBrutal?: number;
  /** 0.8.353 (O-GEAR2): unarmed attacks have the reach property (reach 2 with the empty hand). Absent: reach 1. */
  unarmedReach?: number;
  /** 0.8.353 (O-GEAR2): the feature grants that give a wielded weapon a property (traitSentences.ts
   *  `WeaponPropertyGrant`), kept so the engine reads them again on every hands change (`restampWeaponGrants`) — a grant
   *  gated on the two hands (Bladestorm Technique) follows a mid-fight swap whatever path made it. Absent: nothing is
   *  re-read (every earlier setup replays unchanged). */
  weaponGrants?: import('./traitSentences.js').WeaponPropertyGrant[];
  /** True when the adapter resolved implement eligibility; null then means no eligible implement. Absent preserves legacy fallback. */
  implementResolved?: boolean;
  /** Update 1 (S3, heal.secondWind): a feature lowered what second wind costs this hero (`Passives.secondWindAction`). */
  secondWindAction?: 'minor' | 'free';
  /** S2a (I4): the armor worn, lowercase category from the compendium ('cloth', 'leather', 'hide', 'chainmail', 'scale',
   *  'plate'; 'none' when nothing is equipped) and its weight; the shield carried, if any. The predicate grammar's
   *  "while wearing heavy armor" / "while using a shield" read these. */
  armorCategory?: string | null;
  armorType?: 'light' | 'heavy' | 'none' | null;
  shield?: 'light' | 'heavy' | null;
  consumables?: Combatant['consumables'];
  auras?: AuraDef[];
  regeneration?: Passives['regeneration'];
  critRange?: number;
  expendedPowerIds?: PowerId[];
  /** Update 2 (C4): uses already spent of a card that has more than one (Lay on Hands used once today) — the card
   *  sits down with what is left; spent to nothing, it sits down expended. Absent = every use is there. */
  powerUsesSpent?: Record<PowerId, number>;
  milestones?: number;
  /** Update 1 (S4, resource.powerPoints): the psionic power-point pool's maximum. Seeds
   *  `Combatant.usage.pools.pp` and `usage.poolMax.pp`; a short rest refills the pool to it. */
  powerPoints?: number;
  /** Update 2 (W1-MAGE): choices already made today (`variantGroup` → `groupChoice`) — a campaign table's prepared
   *  spells. Seeds `Combatant.usage.chosen`; an entry naming no card on this seat is dropped. */
  groupChoices?: Record<string, string>;
  itemDailiesUsed?: number;
  deathFailures?: number;
  conditions?: Array<{ kind: ConditionKind; duration: Duration; data?: ConditionData }>;
  traits?: TraitKey[];
  /** 0.8.353 (O-ITEMS2, plan decision 11): the race's Vision field — low-light vision or darkvision (`Passives.vision`). */
  vision?: 'lowLight' | 'darkvision';
  creatureType?: string[];
}

export interface MonsterSetup extends CombatantSetupBase {
  kind: 'monster';
  level: number;
  role: string | null;
  groupRole: GroupRole;
  size: CreatureSize;
  maxHp: number;
  hp?: number;
  /** Explicit source-bound daily surge capacity; omitted preserves monster/legacy zero. */
  surges?: number;
  /** Previously spent surges on a restored setup. */
  surgesUsed?: number;
  /** Explicit healing surge value; omitted keeps quarter-maxHP. */
  surgeValue?: number;
  speed: number;
  speeds?: Speeds;
  abilities?: Record<AbilityKey, number>;
  defenses: Record<DefenseKey, number>;
  saveBonus?: number;
  initiativeBonus?: number;
  perception?: number;
  stealth?: number;
  skills?: Record<string, number>;
  actionPoints?: number;
  powers: PowerDef[];
  passives?: Partial<Passives>;
  xp?: number;
  creatureType?: string[];
  ownerId?: CombatantId | null;
  /** S7: an owned creature's kind and turn (the beast companion the stamp builds; a summon the engine makes). */
  companion?: CompanionInfo;
  stationary?: boolean;
  /** 0.8.348: walks `route` on the exploration clock (see Combatant.patrol). */
  patrol?: PatrolState;
  expendedPowerIds?: PowerId[];
  /** Monster-wide modifiers read out of traits (pack tactics, "+2 damage vs a creature granting combat advantage"). */
  modifiers?: Modifier[];
}

export type CombatantSetup = PcSetup | MonsterSetup;

export interface EncounterSetup {
  seed: number;
  battlefield: Battlefield;
  combatants: CombatantSetup[];
  objects?: EncounterObject[];
  options: EncounterOptions;
}

// ── Views (spoiler-safe projections, §3.17) ───────────────────────────────

/** pass69: a companion DISMISSED at 0 hit points has no view row of its own —
 *  it is off the board — so its owner carries the row and the affordance the
 *  seat needs to call it back. View-only: nothing here changes how a recorded
 *  setup plays. */
export interface ViewDismissedCompanion {
  id: CombatantId;
  /** What the player calls it ("Bear Companion"). */
  label: string;
  /** The printed price, for the button: "minor action, 1 surge". */
  costLabel: string;
  canRecall: boolean;
  /** Why not, when it cannot. */
  whyNot?: string;
}

export interface ViewCombatant {
  /** Own side only: the companions that disappeared and can be called back. */
  dismissedCompanions?: ViewDismissedCompanion[];
  /** 0.8.317 (round 2): squares above the ground (both sides; absent = on the ground). */
  altitude?: number;
  /** 0.8.317 (round 2): own side — the fly speed it has right now (absent = none). */
  flySpeed?: number;
  /** 0.8.353 (O-ITEMS2, plan decision 11): own side — low-light vision or darkvision (absent = normal vision). */
  vision?: 'lowLight' | 'darkvision';
  /** 0.8.317 (round 2, review): own side — what it keeps up by sustaining (a zone, a conjuration, a grab, a
   *  levitation's hover), the action each sustain costs, whether it is already sustained this round, and for a
   *  levitation the up-or-down move each sustain allows (`rise`), where it is now and its limit. */
  sustainables?: Array<{ effectId: string; label: string; action: 'minor' | 'move' | 'standard'; sustained: boolean; rise?: number; altitude?: number; limit?: number; /** 0.8.351 (O-GRAMMAR-C item 5): the card's other Sustain lines' actions. */ alts?: Array<'minor' | 'move' | 'standard'> }>;
  id: CombatantId;
  name: string;
  side: Side;
  controller: Controller;
  kind: CombatantKind;
  pos: Position;
  sizeCells: number;
  size: CreatureSize;
  level: number;
  groupRole: GroupRole;
  role: string | null;
  wound: 'healthy' | 'bloodied' | 'down' | 'dead';
  /** S7: an owned creature names its owner and how it acts, so a seat's bar lists a summon's or a beast's powers
   *  under its name and the tracker skips one that acts on its owner's turn. */
  ownerId?: CombatantId | null;
  companion?: Pick<CompanionInfo, 'kind' | 'acts' | 'label'>;
  hp?: number; maxHp?: number; tempHp?: number; surges?: number; surgeValue?: number;
  bloodied: boolean;
  /** S6: `canEnd` — the owner may end this effect by the `EndEffect` command at that cost (a stance: free; "or
   *  until you end it as a minor action": minor). Own side only. */
  conditions: Array<{ id: EffectInstanceId; kind: ConditionKind; label: string; sourceId: CombatantId | null; durationLabel: string; data?: ConditionData; canEnd?: 'free' | 'minor' | 'standard' }>;
  /** 0.8.366 (Enr252Ol): the penalty its mark gives when not the printed 2 (its marker's Mark of Warding: 3). */
  markPenalty?: number;
  marks: Combatant['marks'];
  designations: Designations;
  actions?: ActionBudget;
  /** Own side (S3, heal.secondWind): what Second Wind costs THIS hero — the standard action the rules
   *  print, unless a feature lowered it (`Passives.secondWindAction`: a dwarf's Dwarven Resilience makes
   *  it a minor, some features make it free). The engine's own `secondWindCost` computes it; the seat's
   *  action bar needs it because it has no engine to ask and the cost is a property of the HERO, not of
   *  the verb. No 'move': `secondWindCost` cannot return one. */
  secondWindAction?: 'standard' | 'minor' | 'free';
  /** Own side: the targeting shape rides along so a client can highlight
   *  legal targets before the engine rules on the command. */
  /** Update 1 (S4, the seat): `granted` + `grantedLabel` = a temporary card and the clock that keeps it
   *  on the bar; `augments` = the printed augment tiers' costs, cheapest first, for the seat's picker;
   *  `poolCost` = what one use draws from `usage.pool`. A `removed` card is not listed at all.
   *  0.8.317: `chargeOnly` = `PowerDef.chargeOnly` — the seat presses it by arming a charge with the card. */
  powers?: Array<{ id: PowerId; name: string; usage: PowerUsage; expended: boolean; usesLeft?: number; action: ActionKind; kind: PowerDef['kind']; usable: boolean; whyNot?: string; area?: AreaSpec; targets?: TargetSpec; vs?: DefenseKey; attackBonus?: number; /** 0.8.351 (O-FLOW-UX): `attack.parts`, for the breakdown. */ attackParts?: Array<{ label: string; value: number }>; keywords?: string[]; granted?: boolean; grantedLabel?: string; augments?: Array<{ cost: number; /** 0.8.330: a stance-granted augmentation (`GrantedAugment.from`). */ from?: string }>; poolCost?: number; chargeOnly?: boolean;
    /** 0.8.353 (O-FLIGHT-C): the squares the card flies its own user (Windwalker, Draconic Torrent, a flyby card) — the
     *  seat's height chip may aim that flight (`AttackOptions.flight.altitude`). */
    ownFlight?: number;
    /** 0.8.348 (F-CONJ): the card conjures into a square the seat picks within `range` (Static Mote, Shaped
     *  Consciousness); the conjurations of the owner it may be made FROM (Shaped Consciousness's fragment); the parent
     *  whose conjuration fires it (never pressed on its own). */
    place?: { range: number; /** 0.8.351 (O-CONJ-A): the squares to pick (a several-conjuration card). */ count?: number }; fromConjurations?: Array<{ id: EffectInstanceId; label: string }>; /** 0.8.351 (O-CONJ-B): the card is made only through one of `fromConjurations` (the Tentacles' secondary power). */ fromRequired?: true; firedBy?: string; /** 0.8.331: a basic attack's weapon, and both hands when each can make it. */ weapon?: string; /** The hand `weapon` is held in (two daggers share a name). */ weaponHand?: 'main' | 'offHand'; weaponChoices?: Array<{ hand: 'main' | 'offHand'; name: string }>;
    /** 0.8.342 (round 2): a "Melee or Ranged weapon" card with both halves in hand — the halves the seat may name
     *  (`AttackOptions.mode`, and `weapon` for a ranged half made with the off hand). */
    attackModes?: Array<{ mode: 'melee' | 'ranged'; hand?: 'main' | 'offHand'; label: string }>;
    /** 0.8.351 (O-WEAPONS): the damage types the card lets the seat choose between (`AttackOptions.damageType`; the first
     *  is the engine's when none is picked). */
    damageTypes?: string[];
    /** 0.8.351 (O-WEAPONS): an item's damage-type switch (the card's `damageRetype` toggle) — the item, the type it
     *  switches to, and whether it is on now (the drawer's switch presses this card). */
    retype?: { item: string; to: string[]; on: boolean; /** 0.8.353 (O-GEAR2): the switch's own end and its price (Hellfire Staff: free) — the drawer ends it with `EndEffect` on `effectId` instead of pressing the card again. */ endAs?: 'free' | 'minor'; effectId?: string };
    /** 0.8.351 (T-WALLS): the card's Effect lays a zone, a wall or a conjuration (readers/laysArea-1105.ts) — placed on
     *  empty squares, the seat confirms it as "Place" with no target. */
    laysArea?: true }>;
  /** Own side (Update 1, S4): the use pools and their maxima — the hero card shows "PP 4/6". */
  pools?: Record<string, number>;
  poolMax?: Record<string, number>;
  /** Own side (Update 1, S4): the party's item-daily budget — `allowed` is 1 + milestones. */
  itemDailies?: { used: number; allowed: number };
  defenses?: Record<DefenseKey, number>;
  effectiveDefenses?: Record<DefenseKey, number>;
  /** Own side: the named terms each effective defence is built from, in the
   *  engine's own order — what the seat opens when it taps "AC 18". The number
   *  alone could not say whether the 18 was armour, a shield, a feat or the
   *  cover it is standing in. */
  defenseTerms?: Record<DefenseKey, RollTerm[]>;
  /** 0.8.351 (F-MISC): own side — the standing misc number on each defence (`Combatant.miscDefense`), zeros left out. */
  miscDefense?: Partial<Record<DefenseKey, number>>;
  /** Own side: belt consumables (potions the host granted). */
  consumables?: Combatant['consumables'];
  /**
   * 0.8.314 (ugzhPd2EA9UordDzSrB6): what the TABLE has in the two hands. The gear drawer shows the
   * sheet, and a swap the engine refuses (no action left, not your turn) leaves the two disagreeing — which is
   * how Jaws of the Wolf came to refuse "not wielding an off-hand weapon" under a drawer showing two longswords.
   * Every wielding requirement is read against these, so the seat can say so.
   */
  hands?: { main: string | null; off: string | null; mainTwoHanded?: boolean;
    /** 0.8.348 (D-WEAPONS): a versatile main-hand weapon held in the two-hand grip (weaponGrip.ts). */
    twoHandGrip?: boolean };
  surgesPerDay?: number;
  className?: string | null;
  characterId?: string | null;
  /** Initiative value while in the order (both sides — the tracker shows it). */
  initiative?: number;
  /** Own side: the modifiers with manual predicates (tri-state toggles). */
  modifiers?: Modifier[];
  status: { dying: boolean; dead: boolean; unconscious: boolean; hidden: boolean; stable: boolean; deathFailures?: number;
    /** 0.8.359: the failed death saves that kill this creature, when it is not the usual three (`fourDeathSaves`). */
    deathSavesToDie?: number;
    /** 0.8.351 (O-TRAITS): dying but conscious and dazed (Unnatural Vitality) — what the dying chip says. */
    dyingConscious?: boolean;
    /** 0.8.348 (D-SIGHT): hidden PER OBSERVER — for the viewing side's own creature, the creatures it is hidden from
     *  that this side can see (the others are not named: the side does not know of them). `hidden` alone says only
     *  "hidden from at least one living enemy". Absent when it is hidden from none.
     *  0.8.349 (U-ROUTE): for another side's creature in the view, the viewing side's OWN living creatures it is hidden
     *  from — always ids of the creatures opposite it that this side knows of. */
    hiddenFrom?: CombatantId[];
    /** 0.8.348 (D-SIGHT): …and the ones among those this side sees that DO see it (no hidden mark for them). */
    seenBy?: CombatantId[] };
  reach: number;
  speed: number;
  alerted: boolean;
  isTurn: boolean;
  /** 0.8.330 (rVbW4vGDYo5ojsYDCW32): `duration` — the aura's clock as the engine keeps it; `does` — what the engine does
   *  with it, in a few words (`areaDoes`). Optional: a view published before 0.8.330 carries neither. */
  auras: Array<{ id: string; label: string; radius: number; duration?: string; does?: string[] }>;
}

export interface PlayerView {
  phase: EncounterPhase;
  round: number;
  turnId: CombatantId | null;
  order: CombatantId[];
  explorationTicks: number;
  combatants: ViewCombatant[];
  /** 0.8.330 (rVbW4vGDYo5ojsYDCW32): the map's zone card — `ownerName` (the maker, or "an unseen creature" where this side
   *  cannot see it), `source` (the power that made it), `duration` (its clock as the engine keeps it), `does` (`areaDoes`).
   *  Optional: a view published before 0.8.330 carries none of them. */
  zones: Array<{ id: EffectInstanceId; label: string; cells: string[]; ownerId: CombatantId; ownerName?: string; source?: string; duration?: string; does?: string[];
    /** 0.8.331: the zone's sight effects as the engine's terrain reads them (`TerrainZone`), so the map shades a cloud
     *  that blocks sight the way the engine does; absent = the zone does not. `band` = how high it reaches. */
    blocksSight?: true; totalConcealment?: true; exceptOwner?: true; band?: { low: number; high: number };
    /** 0.8.353 (O-ITEMS2, plan decision 11): the light the zone puts its squares in (`ZoneEffects.light`). */
    light?: 'bright' | 'dim' | 'dark' }>;
  /** S7: every conjuration on the board — its cells, its owner, whether it is the owner's spirit companion; to the
   *  owner's side, how it may be moved (`canMove`) and dismissed (`canEnd`) and whether it can be attacked. */
  conjurations: Array<{ id: EffectInstanceId; label: string; cells: string[]; ownerId: CombatantId; companion?: 'spirit'; attackable?: boolean; canMove?: ConjurationMove; canEnd?: 'free' | 'minor' | 'standard'; sourcePowerId?: PowerId;
    /** 0.8.348 (F-CONJ): what it fires into at its owner's next turn; whose powers it is an origin for. */
    thenUse?: string; originFor?: string;
    /** 0.8.351 (O-CONJ-B): its owner sees from its square (the owner's seat lights the fog from it). */
    seesFrom?: true;
    /** 0.8.351 (O-CONJ-B): to the owner's side, that it can be expended for a benefit now (free, the owner's turn). */
    canExpend?: true }>;
  /** `attackable`: the object has hit points and can be the target of an
   *  `AttackObject` command (the Ward-stone, a turret). `wound` is the
   *  spoiler-safe read of those hit points; a turret's NUMBERS are held
   *  back from the party side (§19: no enemy hp or defence numbers). */
  objects: Array<Pick<EncounterObject, 'id' | 'kind' | 'label' | 'cells' | 'destroyed'> & { hp?: number; maxHp?: number; wound?: 'healthy' | 'bloodied' | 'down'; attackable?: boolean; armed?: boolean;
    /** 0.8.351 (lane O-GEN): a delve objective's kind, and whether it has been used. */
    objective?: string; used?: boolean }>;
  battlefield: Pick<Battlefield, 'width' | 'height' | 'blocked' | 'difficult' | 'hazard' | 'cover' | 'superiorCover' | 'walls' | 'concealment' | 'totalConcealment' | 'elevation' | 'dimLight' | 'darkness' | 'fogBanks'> & { doors: DoorDef[]; rooms: Array<Pick<RoomDef, 'id' | 'status'>> };
  decisions: Decision[];
  outcome: EncounterState['outcome'];
  /** Delve bookkeeping every seat may see. */
  history: { roomsCleared: string[]; surgesSpent: number; knockouts: number };
  /** 0.8.349 (U-ROUTE): how many enemies this side has seen that are now hidden from every one of its living creatures
   *  (they are not in `combatants`). Absent = none. A seat's Search button reads it. */
  lostToHiding?: number;
  /** 0.8.351 (V-SIGHT-SEAT): the ids of the creatures of another side that are in the fight but not in `combatants`
   *  (never seen by this side, or hidden from every one of its living creatures). Combatant ids are token ids, so a seat
   *  keeps those tokens off its map even where the token's shared `hidden` flag is the DM's (a campaign table). The ids
   *  only — no square, no name. Absent = none. */
  unseenIds?: CombatantId[];
  /** 0.8.351 (O-ROUTE-UX): while one of this side's creatures has the turn in a fight, the squares it would provoke an
   *  opportunity attack by leaving (the engine's own provoke question, `threatSquares.ts`), from the foes this side
   *  sees only, with who would swing. The drawn route shades them. Absent otherwise. */
  threatened?: { moverId: CombatantId; cells: Array<{ x: number; y: number; by: CombatantId[] }>;
    /** 0.8.353 (O-FLOW-UX2): the squares a SHIFT out of provokes (a "provokes when it shifts" rule); absent = none. */
    shiftCells?: Array<{ x: number; y: number; by: CombatantId[] }> };
  /** 0.8.353 (T-LOOT): the run's loot list — to the party side only. Absent = nothing found yet. */
  loot?: LootView[];
  /** Engine schema/version stamp so a client can tell a stale view. */
  version: number;
}

// ── RNG ───────────────────────────────────────────────────────────────────

/** Engine RNG: returns an integer in [1, sides]. The live host wraps the
 *  seeded mulberry32; replay wraps the recorded rngLog. */
export interface EngineRng { die(sides: number): number }

export interface ExecuteResult {
  state: EncounterState;
  events: EncounterEvent[];
  legality: Legality;
}

/** 0.8.353 (O-FLIGHT-C): a fall whose landing waits on its seat's window (engine/fallWindow1106.ts) — the damage is rolled
 *  as it lands (Treetop Lurker and Catstep Boots already counted); the rest of `falling.ts landFall` is made on the answer. */
export interface HeldLanding {
  combatantId: CombatantId;
  squares: number;
  damage: number;
  why: string;
  slowed?: string;
  knockedProne?: boolean;
  /** Catstep Boots halved it: it lands on its feet. */
  half?: boolean;
}
