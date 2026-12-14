/**
 * F-TABLE (0.8.348, Phase 5 of ENCOUNTER-ENGINE-PLAN): a campaign table's placed encounter → an engine setup.
 *
 * The delve's converter (`@heroic4e/shared/proving/mapToEncounter.ts`) is the ONE translation from the map editor's
 * shape to the engine's battlefield; this module only adapts a campaign table to it:
 *
 *   MAP        A campaign map is not a delve: its painted tiles are decoration, not the floor. The table's own
 *              movement rule (VttPage drag → measurePath) blocks on wall segments, closed doors, 'blocking' and
 *              'squeeze' terrain and blocking map objects — never on an unpainted square. So the tile dictionary
 *              goes in EMPTY (open field), every `wall:` tile and every blocking object square rides in as a
 *              'blocking' marker, and walls/doors/terrain convert exactly as a delve's do. A map with no walls is an
 *              open field.
 *   MONSTERS   Every token with a stat block that is not a PC, not an ally and not player-controlled — the delve's
 *              rule — on the active floor. Its current hit points come from the TOKEN (the table may already have
 *              hurt it); a token at 0 HP is left out (it is down, not a combatant). Controller 'host': the DM runs
 *              it by hand; the per-monster "Let the engine play it" toggle hands it to the brain.
 *   ALLIES     Tokens with a stat block marked ally / player-controlled (and no character) sit on the party side,
 *              played by the brain (the delve's hired-companion arrangement); the DM can take one over by hand.
 *              0.8.351 (V-TABLE-A): an ally token the DM handed to a PLAYER ("Give control to …" — the token's owner
 *              is that player, not the host) is played by that player's seat (`player:<uid>`): its turn, its
 *              windows, its cards and its drag are the player's, as a hero's are.
 *   HEROES     `PcSetup`s compiled by the delve's own `loadHeroSetup` from the LIVE character (not a clone), then
 *              `liveToPcSetup` lays the live doc over them: hit points, temporary hit points, surges spent and
 *              the powers already used today. `liveConditionCommands` re-applies the plain conditions the live doc
 *              carries once the encounter has started.
 *
 * Pure: no Firestore, no clock, no rng. tests/unit/table-engine-setup.test.ts.
 */

import type {
  Combatant, Command, ConditionKind, Controller, EncounterOptions, EncounterSetup, MonsterSetup, PcSetup,
} from '@heroic4e/shared/combat/types.js';
import { mapToEncounter, type ForgeMapInput } from '@heroic4e/shared/proving/mapToEncounter.js';
import { monsterSetupFrom } from '@heroic4e/shared/combat/compileMonster.js';
import type { Monster } from '@heroic4e/shared';
import { carryBack } from './tableConditions.js';
import { PREPARED_MARK, preparedMark } from '@heroic4e/shared/rules/spellbookPairs.js';
import { usesAtSetup } from '@heroic4e/shared/combat/setup.js';

/** What the table's map store holds (a structural subset of the VTT store). */
export interface TableMapSnapshot {
  width: number;
  height: number;
  cellSize: number;
  tiles?: Record<string, string>;
  walls: ForgeMapInput['walls'];
  doors: ForgeMapInput['doors'];
  terrainMarkers?: Array<{ cell: string; type: string; visible?: boolean }>;
  /** Squares a blocking map object covers (`objectBlockedCells`). */
  blockedCells?: Iterable<string>;
  elevations?: Record<string, number>;
}

/** The token fields the conversion reads (a structural subset of `MapToken`). */
export interface TableTokenLike {
  id: string;
  name: string;
  x: number;
  y: number;
  size?: string;
  hidden?: boolean;
  monsterData?: string | null;
  alignment?: string;
  isPlayerControlled?: boolean;
  characterId?: string;
  ownerId?: string;
  elevation?: number;
  /** 0.8.367 (lane C follow-up): squares up in the air (the by-hand Fly's height, the engine mirror's altitude). */
  altitude?: number | null;
  currentHp?: number;
  maxHp?: number;
  trapData?: string | null;
  encounterLabel?: string;
  /** 0.8.351 (V-TABLE-B): what the table put on the token — carried into an engine run (tableConditions.ts). */
  activeConditions?: Array<{ conditionId: string; duration?: { type?: string; whose?: string } | null; source?: string | null; markerName?: string | null; bonuses?: Record<string, number> | null }>;
  ongoingDamage?: Array<{ amount: number; type: string }>;
  markedBy?: string | null;
}

/** The slice of a character's live doc (`characters/{id}/live/current`) the table reads and writes. */
export interface TableLiveDoc {
  currentHp?: number;
  maxHp?: number;
  tempHp?: number;
  surgesUsed?: number;
  maxSurges?: number;
  actionPoints?: number;
  milestones?: number;
  conditions?: string[];
  saveEnds?: string[];
  /** The sheet's own clocks for its conditions ('encounter', 'endOfMyNextTurn', 'startOfMyNextTurn'; absent = save ends). */
  conditionDurations?: Record<string, string>;
  ongoingDamage?: Array<{ amount: number; type: string }>;
  powersUsed?: Record<string, boolean>;
  /** Uses spent per card, and the spellbook's `prepared:<id>` marks (shared/rules/spellbookPairs.ts). */
  powerUsesSpent?: Record<string, number>;
  secondWindUsed?: boolean;
  deathSaves?: { successes: number; failures: number };
}

/** Engine options for a campaign table: combat from the start, the DM's table rules (RAW death saves, the attacker
 *  chooses a knock-out), saves and recharges rolled by the engine, no stalemate escalation. */
export function tableEngineOptions(reactionWindowMs: number): EncounterOptions {
  return {
    mode: 'table',
    exploration: false,
    knockOutPolicy: 'ask',
    reactionWindowMs,
    autoPlayerReactions: false,
    autoWipe: false,
    stalemateRounds: 0,
    maxRounds: 1000,
    monstersCoupDeGrace: false,
    autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: true },
  };
}

const isEnemyToken = (t: TableTokenLike): boolean =>
  !!t.monsterData && !t.characterId && !t.isPlayerControlled && t.alignment !== 'ally' && !t.trapData;
const isAllyToken = (t: TableTokenLike): boolean =>
  !!t.monsterData && !t.characterId && (t.isPlayerControlled === true || t.alignment === 'ally');
const isDown = (t: TableTokenLike): boolean => typeof t.currentHp === 'number' && t.currentHp <= 0;

/** 0.8.351 (V-TABLE-A): who plays an ally creature — the player the DM handed its token to, else the brain. */
export function allyControllerFor(t: Pick<TableTokenLike, 'ownerId'>, hostUid: string | null | undefined): Controller {
  return t.ownerId && hostUid && t.ownerId !== hostUid ? `player:${t.ownerId}` : 'brain';
}

/** The table's map + the enemy tokens → the converter's input (see the header for why tiles go in empty). */
export function tableForgeInput(map: TableMapSnapshot, tokens: TableTokenLike[]): ForgeMapInput {
  const markers: Array<{ cell: string; type: string; visible?: boolean }> = [...(map.terrainMarkers ?? [])];
  const seen = new Set(markers.filter(m => m.type === 'blocking').map(m => m.cell));
  const block = (cell: string): void => { if (!seen.has(cell)) { seen.add(cell); markers.push({ cell, type: 'blocking' }); } };
  for (const [cell, tile] of Object.entries(map.tiles ?? {})) if (typeof tile === 'string' && tile.startsWith('wall:')) block(cell);
  for (const cell of map.blockedCells ?? []) block(cell);
  return {
    width: map.width,
    height: map.height,
    cellSize: map.cellSize || 64,
    tiles: {},
    walls: map.walls ?? [],
    doors: map.doors ?? [],
    terrainMarkers: markers,
    traps: [],
    tokens: tokens.filter(t => isEnemyToken(t) && !isDown(t)).map(t => ({
      id: t.id, name: t.name, x: t.x, y: t.y, ...(t.size ? { size: t.size } : {}),
      monsterData: t.monsterData ?? undefined, elevation: t.elevation ?? 0,
      ...(t.maxHp != null ? { maxHp: t.maxHp } : {}), ...(t.currentHp != null ? { currentHp: t.currentHp } : {}),
    })),
    rooms: [],
    ...(map.elevations && Object.keys(map.elevations).length ? { elevations: map.elevations } : {}),
    // A campaign map has no rooms to give a ceiling; open sky unless the map says so (flying is not capped).
    ceiling: null,
  };
}

/** 0.8.351 (V-TABLE-B, plan decision 26): the battlefield of the floor the table shows now — what `SwitchFloor` carries
 *  when the DM moves the fight to it. The same conversion as Start, without the monsters (they are already seated). */
export function tableBattlefield(map: TableMapSnapshot, floor: number): EncounterSetup['battlefield'] {
  const conv = mapToEncounter(tableForgeInput(map, []), { alerted: true });
  return { ...conv.battlefield, floor };
}

/** The token's own hit points (the table may already have hurt it), clamped to the stat block's maximum. */
function withTokenHp<T extends { maxHp?: number; hp?: number }>(setup: T, tok: TableTokenLike | undefined): T {
  if (!tok || typeof tok.currentHp !== 'number') return setup;
  const max = typeof setup.maxHp === 'number' ? setup.maxHp : tok.maxHp ?? tok.currentHp;
  return { ...setup, hp: Math.max(0, Math.min(max, Math.floor(tok.currentHp))) };
}

/** Update 2 (C1): who plays the monsters when the table runs the rules. */
export type MonstersBy = 'dm' | 'table';

/** Where the last choice is remembered (this browser). */
export const MONSTERS_BY_KEY = 'heroic4e_table_monsters_by';

/**
 * The choice "Start a fight" opens on: the one made last time on this browser, else the table's when nobody but the
 * DM has a character on the map (a table of one has nobody to run the monsters against), else the DM's.
 */
export function defaultMonstersBy(remembered: string | null | undefined, solo: boolean): MonstersBy {
  if (remembered === 'dm' || remembered === 'table') return remembered;
  return solo ? 'table' : 'dm';
}

export interface TableSetupResult {
  setup: EncounterSetup;
  warnings: string[];
  /** Engine ids (= token ids) of the enemies the DM runs, the party-side creatures, and the heroes. */
  enemyIds: string[];
  allyIds: string[];
  heroIds: string[];
  /** Tokens with a stat block that were left out, with why. */
  skipped: Array<{ id: string; name: string; why: string }>;
}

/** Assemble the engine setup for a campaign table. `heroes` are already compiled (and laid over the live docs). */
export function tableEncounterSetup(opts: {
  map: TableMapSnapshot;
  tokens: TableTokenLike[];
  heroes: PcSetup[];
  seed: number;
  reactionWindowMs: number;
  /** The host's uid (0.8.351): an ally token owned by anyone else is that player's creature. */
  hostUid?: string | null;
  /** 0.8.351 (V-TABLE-B, plan decision 26): the floor the fight is on, and the creature tokens standing on the map's
   *  OTHER floors (each with its `floor`). They are seated away: in the roster, off this floor's board. */
  floor?: number;
  awayTokens?: Array<TableTokenLike & { floor?: number }>;
  /** Update 2 (C1): who plays the monsters from the first turn — the DM by hand (the default), or the table (the
   *  engine's brain: a table of one, or a DM who would rather watch). Either way any one creature can be handed
   *  across during the fight (`SetController`). */
  monstersBy?: MonstersBy;
}): TableSetupResult {
  const enemyController: Controller = opts.monstersBy === 'table' ? 'brain' : 'host';
  const skipped: TableSetupResult['skipped'] = [];
  for (const t of opts.tokens) {
    if ((isEnemyToken(t) || isAllyToken(t)) && isDown(t)) skipped.push({ id: t.id, name: t.name, why: 'at 0 hit points' });
  }
  const conv = mapToEncounter(tableForgeInput(opts.map, opts.tokens), { alerted: true });
  const warnings = conv.warnings.filter(w => !w.startsWith('tiles:'));
  const byId = new Map(opts.tokens.map(t => [t.id, t]));
  const enemies: MonsterSetup[] = conv.monsters.map(m => withTokenHp({ ...m, controller: enemyController, alerted: true, roomId: null }, byId.get(m.id)));
  for (const t of opts.tokens) {
    if (isEnemyToken(t) && !isDown(t) && !enemies.some(m => m.id === t.id)) skipped.push({ id: t.id, name: t.name, why: 'its stat block did not compile' });
  }
  const allies: MonsterSetup[] = [];
  for (const t of opts.tokens) {
    if (!isAllyToken(t) || isDown(t)) continue;
    try {
      const parsed = JSON.parse(t.monsterData as string) as Monster;
      allies.push(withTokenHp(monsterSetupFrom(parsed, {
        id: t.id, name: t.name, pos: { x: t.x, y: t.y, elev: t.elevation ?? 0 },
        side: 'party', controller: allyControllerFor(t, opts.hostUid), roomId: null, alerted: true, hidden: false,
      }), t));
    } catch (e) {
      skipped.push({ id: t.id, name: t.name, why: `its stat block did not compile (${(e as Error).message})` });
    }
  }
  // 0.8.351 (V-TABLE-B): the monsters and ally creatures of the other floors, seated away on their floor.
  for (const t of opts.awayTokens ?? []) {
    if (!(isEnemyToken(t) || isAllyToken(t))) continue;
    if (isDown(t)) { skipped.push({ id: t.id, name: t.name, why: 'at 0 hit points' }); continue; }
    try {
      const parsed = JSON.parse(t.monsterData as string) as Monster;
      const ally = isAllyToken(t);
      const m = withTokenHp(monsterSetupFrom(parsed, {
        id: t.id, name: t.name, pos: { x: t.x, y: t.y, elev: t.elevation ?? 0 },
        side: ally ? 'party' : 'enemy', controller: ally ? allyControllerFor(t, opts.hostUid) : enemyController, roomId: null, alerted: true, hidden: false,
      }), t);
      (ally ? allies : enemies).push({ ...m, away: t.floor ?? 0 });
    } catch (e) {
      skipped.push({ id: t.id, name: t.name, why: `its stat block did not compile (${(e as Error).message})` });
    }
  }
  const heroes = opts.heroes.map(h => ({ ...h, alerted: true }));
  // 0.8.367 (lane C follow-up): a token the by-hand table has flying (Fly, the height bar) sits down at that height — it
  // had sat down on the ground, and the flier landed with nothing said. From then on the engine holds it up or lets it
  // fall by its own rules (a creature with no way to stay aloft falls at the end of its turn, engine/altitude.ts).
  const heightOf = new Map([...opts.tokens, ...(opts.awayTokens ?? [])].map(t => [t.id, Math.floor(Math.max(0, t.altitude ?? 0))]));
  const aloft = <T extends { id: string }>(c: T): T => ((heightOf.get(c.id) ?? 0) >= 1 ? { ...c, altitude: heightOf.get(c.id) } : c);
  const setup: EncounterSetup = {
    seed: opts.seed,
    battlefield: { ...conv.battlefield, floor: opts.floor ?? 0 },
    combatants: [...heroes, ...allies, ...enemies].map(aloft),
    objects: conv.objects,
    options: tableEngineOptions(opts.reactionWindowMs),
  };
  return {
    setup, warnings, skipped,
    enemyIds: enemies.map(m => m.id), allyIds: allies.map(m => m.id), heroIds: heroes.map(h => h.id),
  };
}

/** Who commands a hero at the table: its controlling player's seat, or the host's own seat when that is the DM. */
export function tableControllerFor(controllerUid: string, hostUid: string): Controller {
  return controllerUid === hostUid ? 'host' : `player:${controllerUid}`;
}

/** Lay a character's live doc over its freshly compiled setup: hit points, temp HP, surges spent, powers used. */
export function liveToPcSetup(pc: PcSetup, live: TableLiveDoc | null | undefined): PcSetup {
  if (!live) return pc;
  const out: PcSetup = { ...pc };
  if (typeof live.currentHp === 'number' && Number.isFinite(live.currentHp)) {
    // A negative live value is a dying hero; the engine reads hp <= 0 as dying too.
    out.hp = Math.min(pc.maxHp, Math.floor(live.currentHp));
  }
  if (typeof live.tempHp === 'number' && live.tempHp > 0) out.tempHp = Math.floor(live.tempHp);
  if (typeof live.surgesUsed === 'number' && live.surgesUsed > 0) out.surgesUsed = Math.min(pc.surges, Math.floor(live.surgesUsed));
  if (typeof live.actionPoints === 'number' && live.actionPoints >= 0) out.actionPoints = Math.floor(live.actionPoints);
  const used = Object.entries(live.powersUsed ?? {}).filter(([, v]) => v).map(([k]) => k);
  if (used.length) {
    const ids = new Set(pc.powers.map(p => p.id));
    const expended = used.filter(id => ids.has(id));
    if (expended.length) out.expendedPowerIds = [...new Set([...(pc.expendedPowerIds ?? []), ...expended])];
  }
  // Update 2 (C4): a card with several uses that has some spent on the sheet (Lay on Hands once today) sits down
  // with what is left. (Before, it sat down full: the sheet said "2 of 3 left" and the fight gave all three.)
  const partly: Record<string, number> = {};
  for (const p of pc.powers) {
    const n = Math.floor(Number(live.powerUsesSpent?.[p.id] ?? 0));
    if (n > 0 && p.usage.kind !== 'consumable' && usesAtSetup(p, pc.abilities) != null) partly[p.id] = n;
  }
  if (Object.keys(partly).length) out.powerUsesSpent = { ...(pc.powerUsesSpent ?? {}), ...partly };
  // Update 2 (W1-MAGE): the spells the table has marked prepared today (`prepared:<id>`, set by the first cast of a
  // spellbook pair at the by-hand table) are the seat's choices of the day — the other spell of each slot sits down
  // not prepared, whether or not the prepared one has been cast yet.
  const prepared = new Set(Object.entries(live.powerUsesSpent ?? {}).filter(([k, v]) => k.startsWith(PREPARED_MARK) && Number(v) > 0).map(([k]) => k.slice(PREPARED_MARK.length)));
  if (prepared.size) {
    const choices: Record<string, string> = {};
    for (const p of pc.powers) if (p.variantGroup && p.groupChoice && prepared.has(p.groupChoice)) choices[p.variantGroup] = p.groupChoice;
    if (Object.keys(choices).length) out.groupChoices = { ...(pc.groupChoices ?? {}), ...choices };
  }
  return out;
}

/** The plain conditions the engine can re-apply from a live doc's tag list (no source creature needed). */
const LIVE_CONDITIONS: ReadonlySet<string> = new Set<ConditionKind>([
  'blinded', 'dazed', 'deafened', 'immobilized', 'prone', 'restrained', 'slowed', 'stunned', 'weakened',
]);

/** Host commands that re-apply a hero's live conditions and ongoing damage once the encounter has started. Saves
 *  that the live doc lists as save-ends stay save-ends; anything else lasts until the end of the encounter. */
export function liveConditionCommands(heroId: string, live: TableLiveDoc | null | undefined): Command[] {
  if (!live) return [];
  const saveEnds = new Set(live.saveEnds ?? []);
  const out: Command[] = [];
  for (const k of new Set(live.conditions ?? [])) {
    if (!LIVE_CONDITIONS.has(k)) continue;
    out.push({
      type: 'ApplyEffect', actorId: 'host', targetId: heroId, label: 'from the sheet',
      effect: { kind: 'condition', condition: k as ConditionKind, duration: saveEnds.has(k) ? 'saveEnds' : 'encounter', who: 'target' },
    });
  }
  for (const o of live.ongoingDamage ?? []) {
    if (!o || !(o.amount > 0)) continue;
    out.push({
      type: 'ApplyEffect', actorId: 'host', targetId: heroId, label: 'from the sheet',
      effect: { kind: 'ongoing', amount: Math.floor(o.amount), type: o.type || 'untyped', duration: { kind: 'saveEnds' }, who: 'target' },
    });
  }
  return out;
}

/**
 * End of an engine run at the table: the live-doc patch for a hero. Hit points, temporary hit points, surges, action
 * points, milestones, the conditions that outlast the fight (save-ends and ongoing), death saves and second wind, and
 * the powers used — the sheet's own marks from before the fight merged with what the engine spent (the run's mirror
 * wrote only the engine's ids, so a used item power the engine does not model would otherwise come back unused).
 * `engine: false` hands the sheet back to the player.
 */
export function tableWriteBack(c: Combatant, before: TableLiveDoc | null | undefined, nameOf?: (id: string) => string | null): Record<string, unknown> {
  const powersUsed: Record<string, boolean> = { ...(before?.powersUsed ?? {}) };
  for (const p of c.powers) {
    if (p.expended) powersUsed[p.def.id] = true;
    else if (powersUsed[p.def.id]) delete powersUsed[p.def.id];
  }
  // Update 2 (C4): the sheet's per-card counters, as the fight left them. Two things ride this map:
  //  - the uses spent of a card with several (the engine's `usesLeft` against what it started with): 1 of 3 spent
  //    goes back as 1, a card spent out is `powersUsed` alone, a card back to full has no entry;
  //  - the spellbook's choice of the day (`usage.chosen`: slot → the spell cast first) as the table's own
  //    `prepared:<id>` mark, so the by-hand table, the sheet and the next fight all know its twin is not prepared.
  // Everything else in the map (a consumable's count, a mark the engine does not model) is kept as it was.
  const usesSpent: Record<string, number> = { ...(before?.powerUsesSpent ?? {}) };
  for (const p of c.powers) {
    if (p.usesLeft == null || p.def.usage.kind === 'consumable') continue;
    const max = usesAtSetup(p.def, c.abilities);
    if (max == null) continue;
    const gone = Math.max(0, max - p.usesLeft);
    if (gone > 0 && gone < max && !p.expended) usesSpent[p.def.id] = gone;
    else delete usesSpent[p.def.id];
  }
  for (const choice of Object.values(c.usage.chosen ?? {})) if (choice) usesSpent[preparedMark(choice)] = 1;
  const lasting = carryBack(c, nameOf);
  return {
    currentHp: c.status.dead ? Math.min(0, c.hp) : c.hp,
    maxHp: c.maxHp,
    tempHp: Math.max(0, c.tempHp),
    surgesUsed: Math.max(0, c.surgesPerDay - c.surges),
    maxSurges: c.surgesPerDay,
    surgeValue: c.surgeValue,
    actionPoints: c.actions.actionPoints,
    milestones: c.usage.milestones,
    conditions: lasting.tags,
    saveEnds: lasting.saveEnds,
    // 0.8.366 (fix lane F1): what goes back outlasted the fight, so it has no set end — no 'encounter' tag (the sheet
    // reads an id with no tag and not in `saveEnds` as no set end; utils/conditionTiming durationFromLive).
    conditionDurations: {},
    ongoingDamage: lasting.ongoing,
    powersUsed,
    powerUsesSpent: usesSpent,
    deathSaves: { successes: c.status.stable ? 3 : 0, failures: c.status.deathFailures },
    secondWindUsed: c.history.secondWindUsed,
    engine: false,
  };
}

/** End of an engine run: a token's hit points in the table's shape (a dying hero keeps its negative total; a
 *  monster stops at 0). */
export function tableTokenWriteBack(c: Combatant, nameOf?: (id: string) => string | null): {
  currentHp: number; maxHp: number; tempHp: number;
  activeConditions: ReturnType<typeof carryBack>['tokenConditions']; statusEffects: string[]; markedBy: null; markSource: null;
  ongoingDamage?: Array<{ amount: number; type: string }>;
} {
  const hp = c.status.dead ? 0 : c.kind === 'pc' ? c.hp : Math.max(0, c.hp);
  const out = { currentHp: hp, maxHp: c.maxHp, tempHp: Math.max(0, c.tempHp) };
  // 0.8.351 (V-TABLE-B): a monster's (or NPC's) conditions live on its token — what outlasts the fight goes back there,
  // the NOTED chips it came in with included. A hero's go to its sheet (`tableWriteBack`).
  // 0.8.366 (fix lane F1 — the verifier's 37b/38a: a creature still marked when the next fight started, a badge of
  // Slowed after End): the fight's mirror wrote the token's badges (`statusEffects`), its mark (`markedBy`, `markSource`)
  // and — on a hero's token too — its conditions; End wrote only the conditions list, of monsters only, so the badges
  // and the mark stayed, and the next Start carried the mark back in from `markedBy`. Every token now gets all four: a
  // hero's token none (its lasting conditions are on its sheet), a monster's what outlasts the fight.
  if (c.kind === 'pc') return { ...out, activeConditions: [], statusEffects: [], markedBy: null, markSource: null };
  const back = carryBack(c, nameOf);
  return { ...out, activeConditions: back.tokenConditions, statusEffects: back.tokenConditions.map(k => k.conditionId), markedBy: null, markSource: null, ongoingDamage: back.ongoing };
}
