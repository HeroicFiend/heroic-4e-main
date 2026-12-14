/**
 * Spoiler-safe projections (§3.17): what a side (or a seat) is allowed to
 * see. Enemies show wound state only; unseen combatants and hidden
 * objects are omitted; own-side combatants carry actions, powers with
 * usability, and condition-adjusted defenses.
 */

import { lootView } from './engine/loot.js';
import { normalizeMiscDefense } from './miscModifiers.js';
import { visionOf } from './lightVision1106.js';
import { itemDailyAllowance } from '../rules/itemDailyBudget.js';
import type {
  ActionKind, AuraDef, Combatant, CombatantId, DefenseKey, EncounterState, PlayerView, PowerDef, PowerUsage, RollTerm, Side, ViewCombatant, ZoneEffects,
} from './types.js';
import { CONDITION_LABELS, has, whyCannotAct, isUnconscious, targetDefenseConditionTerms, conditionChipLabel, stanceShapeWord } from './conditions.js';
import { forbids, hiddenFromIds, hiddenFromSide, immediateSpent, IMMEDIATE_SPENT, movementState, deathSavesToDie } from './conditions.js';
import { durationLabel, ownerMayEnd, clockOwnerId } from './durations.js';
import { defenseWithTerms } from './modifiers.js';
import { actsOnOwnersTurn, dismissedCompanionsOf, whyCannotRecall } from './companions.js';
import { secondWindCost } from './engine/commands.js';
import { grantedAugmentsFor, attackModeOptions } from './engine/attack.js';
import { rangedBasicRefusal, weaponRangedArea, basicAttackHands } from './setup.js';
import { flySpeedOf } from './engine/altitude.js';
import { stanceEndCost } from './dGrammar.js';
import { conjurationPowerView } from './engine/conjurations.js';
import { laysAreaView } from './readers/laysArea-1105.js';
import { mainHeldInBothHands } from './weaponGrip.js';
import { damageTypeChoiceView, retypeSwitchView } from './viewRetype.js';
import { threatenedSquares } from './threatSquares.js';
import { chosenAgainst, notPreparedWords } from './engine/groupChoice.js';
import type { PowerDef as OwnFlightDef } from './types.js';
import { markPenaltyOf } from './defenseBoostFlags1129.js';

/** 0.8.353 (O-FLIGHT-C): the squares of a card's own fly-move (the user's), 0 when it has none. */
export function ownFlightSquares(def: OwnFlightDef): number {
  for (const e of [...(def.before ?? []), ...def.effect, ...def.hit]) {
    if (e.kind === 'move' && e.mode === 'fly' && (!e.who || e.who === 'self') && typeof e.squares === 'number') return e.squares;
  }
  return 0;
}

function viewerSide(state: EncounterState, forWhom: Side | string): { side: Side; uid: string | null } {
  if (forWhom === 'party' || forWhom === 'enemy' || forWhom === 'neutral') return { side: forWhom, uid: null };
  const mine = Object.values(state.combatants).find(c => c.controller === `player:${forWhom}` || (forWhom === 'host' && c.controller === 'host'));
  return { side: mine?.side ?? 'party', uid: forWhom };
}

function usableNow(state: EncounterState, c: Combatant, p: Combatant['powers'][number]): { usable: boolean; whyNot?: string } {
  const cannot = whyCannotAct(c);
  if (cannot) return { usable: false, whyNot: cannot };
  if (p.expended) return { usable: false, whyNot: 'expended' };
  // 0.8.354: a card whose shared-use twin is spent (`variantGroup`) is not usable either — the command was already
  // refused (attack.ts `checkPowerUse`) and the card already showed as expended; `usable` said yes. A spellbook's pair
  // (uUt8YDIx) says the rule: the twin is not prepared.
  if (p.def.variantGroup) {
    const spent = c.powers.find(o => o !== p && o.expended && o.def.variantGroup === p.def.variantGroup);
    if (spent) return { usable: false, whyNot: p.def.variantGroup.startsWith('spellbook:') ? `not prepared today — ${spent.def.name} was cast from the same spellbook slot` : `expended (used as ${spent.def.name})` };
    // Update 2 (W1-MAGE): the day's choice outlasts the short rest that gave the cast spell back.
    const chosen = chosenAgainst(c, p.def);
    if (chosen) return { usable: false, whyNot: notPreparedWords(chosen) };
  }
  // Update 1 (S4): a pooled power costs `poolCost` from its pool; an item daily draws on the party's
  // budget (one use, plus one per milestone) rather than on the card.
  if (p.def.usage.kind === 'encounter' && p.def.usage.pool && (c.usage.pools?.[p.def.usage.pool] ?? 0) < (p.def.poolCost ?? 1)) return { usable: false, whyNot: `no ${p.def.usage.pool} uses left` };
  if (p.def.usage.kind === 'itemDaily' && c.usage.itemDailiesUsed >= itemDailyAllowance(c.level, c.usage.milestones)) return { usable: false, whyNot: 'no item daily use left before the next milestone' };
  const turnId = state.turnIndex >= 0 ? state.order[state.turnIndex] : null;
  const a = p.def.action as ActionKind;
  // S7: an owned creature that acts on its owner's turn (a summon's command, the beast's bite) is usable on the
  // OWNER's turn and priced against the owner's budget — as the engine rules it (the matrix's dead command button).
  const owner = c.ownerId && actsOnOwnersTurn(c) ? state.combatants[c.ownerId] ?? null : null;
  const payer = owner ?? c;
  const myTurn = turnId === c.id || (!!owner && turnId === owner.id);
  if (a === 'immediateInterrupt' || a === 'immediateReaction') {
    if (myTurn) return { usable: false, whyNot: 'not on your own turn' };
    if (immediateSpent(c)) return { usable: false, whyNot: IMMEDIATE_SPENT };
    return { usable: true };
  }
  if (a === 'opportunity') return { usable: false, whyNot: 'opportunity attacks come from decisions' };
  if (state.phase === 'exploration' && p.def.kind === 'attack') return { usable: false, whyNot: 'no combat' };
  if (!myTurn && state.phase !== 'exploration') return { usable: false, whyNot: owner ? `not ${owner.name}'s turn` : 'not your turn' };
  // 0.8.330 (WsWmnyiuDTrt46rdx9X6 8a/8b): exploration has no action economy — the engine asks for no action there
  // (`checkPowerUse`), so the last fight's spent budget does not grey the card out between fights.
  if (state.phase === 'exploration') {
    if (p.def.oncePerRound && c.history.powersUsedThisRound.includes(p.def.id)) return { usable: false, whyNot: 'once per round' };
    return { usable: true };
  }
  if (payer.actions.charged && a !== 'free' && a !== 'none') return { usable: false, whyNot: 'charged this turn' };
  const free = !!c.ownerId && c.actions.freeUsedThisTurn.includes('__freeCommand__');
  const need = free || (a === 'standard' ? payer.actions.standard > 0 : a === 'move' ? payer.actions.move > 0 || payer.actions.standard > 0 : a === 'minor' ? payer.actions.minor > 0 || payer.actions.move > 0 || payer.actions.standard > 0 : true);
  if (!need) return { usable: false, whyNot: `no ${a} action left` };
  if (p.def.oncePerRound && c.history.powersUsedThisRound.includes(p.def.id)) return { usable: false, whyNot: 'once per round' };
  // 0.8.317 (Rhino Strike): a charge-only card is pressed to arm a charge, so it is usable when a charge is.
  if (p.def.chargeOnly && p.def.charge !== 'required') {
    if (has(c, 'prone')) return { usable: false, whyNot: 'a prone creature cannot charge' };
    const ms = movementState(c);
    if (!ms.canMove) return { usable: false, whyNot: `cannot charge: ${ms.reason ?? 'cannot move'}` };
    if (forbids(c, 'charge')) return { usable: false, whyNot: 'cannot charge' };
  }
  // 0.8.319: a hero's ranged basic attack needs a ranged or thrown weapon in hand.
  const unarmed = rangedBasicRefusal(c, p.def);
  if (unarmed) return { usable: false, whyNot: unarmed };
  return { usable: true };
}

/**
 * 0.8.330 (rVbW4vGDYo5ojsYDCW32): what a zone or an aura does, in a few words, for the map's hover/tap card.
 * Only the fields the engine runs are named — a rider it applies is said as "an effect", never described past what the
 * table does.
 */
export function areaDoes(effects: ZoneEffects | undefined, activeWhile?: AuraDef['activeWhile']): string[] {
  const e: ZoneEffects = effects ?? {};
  const out: string[] = [];
  if (e.totalConcealment) out.push('totally obscured');
  else if (e.concealment) out.push('concealment');
  if (e.blocksSight) out.push('blocks line of sight');
  if (e.difficult) out.push('difficult terrain');
  if (e.attackPenalty) out.push(`${-Math.abs(e.attackPenalty)} to attack rolls`);
  const ticks = [...(e.onEnter ?? []), ...(e.onStartTurn ?? []), ...(e.onEndTurn ?? [])];
  // 0.8.331 (Wildfire Aura: "Any enemy that ends its turn in the aura takes fire damage"): the moments that are printed —
  // an end-of-turn aura had read "on entering or starting a turn there".
  const when = [e.onEnter?.length ? 'entering' : null, e.onStartTurn?.length ? 'starting a turn' : null, e.onEndTurn?.length ? 'ending a turn' : null].filter(Boolean);
  const moments = when.length > 1 ? `${when.slice(0, -1).join(', ')} or ${when[when.length - 1]}` : when[0] ?? '';
  if (ticks.some(x => x.kind === 'damage')) out.push(`damage on ${moments} there`);
  else if (ticks.length) out.push(`an effect on ${moments} there`);
  if (e.whileInside?.length) {
    // A condition the engine applies while inside is named ("blinded while inside" — Cloud of Darkness); anything else
    // it applies is "an effect".
    const named = [...new Set(e.whileInside.flatMap(x => (x.kind === 'condition' ? [CONDITION_LABELS[x.condition] ?? x.condition] : [])))];
    const other = e.whileInside.some(x => x.kind !== 'condition');
    if (named.length) out.push(`${named.join(', ').toLowerCase()} while inside`);
    if (other) out.push('an effect while inside');
  }
  if (e.onSurge?.length) out.push('an effect on spending a healing surge there');
  const who = e.filter === 'enemy' ? "its maker's enemies" : e.filter === 'ally' ? "its maker's allies" : e.filter === 'allyOrSelf' ? 'its maker and allies' : e.filter === 'self' ? 'its maker' : null;
  // One "for …" only when one filter covers every field (Vexing Cloud's per-field filters would make it a lie).
  if (who && out.length && !Object.keys(e.filters ?? {}).length) out.push(`for ${who}`);
  if (e.exceptOwner) out.push('its maker is exempt');
  if (activeWhile === 'notBloodied') out.push('only while its maker is not bloodied');
  else if (activeWhile === 'bloodied') out.push('only while its maker is bloodied');
  else if (activeWhile === 'canTakeOpportunityActions') out.push('only while its maker can take opportunity actions');
  return out;
}

/** 0.8.330 (rVbW4vGDYo5ojsYDCW32): an aura's clock — the condition that keeps it (a power's aura), the stance it rides,
 *  or none (the creature's own). */
/** 0.8.348 (D-SIGHT): hidden per observer for one of the viewing side's own creatures — the enemies it is hidden from
 *  and the ones that see it, among the enemies this side can see (`hiddenFromIds`). Nothing when it is not hidden. */
function perObserverHidden(state: EncounterState, c: Combatant, side: Side): { hiddenFrom?: CombatantId[]; seenBy?: CombatantId[] } {
  if (!c.status.hidden) return {};
  const known = (o: Combatant): boolean => o.side !== c.side && o.kind !== 'object' && !o.status.dead && !o.status.removed
    && o.status.seenBy.includes(side) && !hiddenFromSide(state, o, side);
  const from = new Set(hiddenFromIds(state, c));
  const visible = Object.values(state.combatants).filter(known).map(o => o.id).sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
  const hiddenFrom = visible.filter(id => from.has(id));
  const seenBy = visible.filter(id => !from.has(id));
  return { ...(hiddenFrom.length ? { hiddenFrom } : {}), ...(seenBy.length ? { seenBy } : {}) };
}

/** 0.8.349 (U-ROUTE): the other half — a creature of ANOTHER side that this side sees (it is in the view): which of the
 *  viewing side's own living creatures it is hidden from, and which of them see it. The side knows what each of its own
 *  creatures sees; the seat's Search button and the target pane's "hidden from you" read it. Nothing when not hidden. */
function hiddenFromOurs(state: EncounterState, c: Combatant, side: Side): { hiddenFrom?: CombatantId[]; seenBy?: CombatantId[] } {
  if (!c.status.hidden) return {};
  const from = new Set(hiddenFromIds(state, c));
  const ours = Object.values(state.combatants)
    .filter(o => o.side === side && o.kind !== 'object' && !o.status.dead && !o.status.removed)
    .map(o => o.id).sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
  const hiddenFrom = ours.filter(id => from.has(id));
  const seenBy = ours.filter(id => !from.has(id));
  return { ...(hiddenFrom.length ? { hiddenFrom } : {}), ...(seenBy.length ? { seenBy } : {}) };
}

function auraClock(c: Combatant, a: AuraDef, nameOf: (id: string) => string): string {
  const kept = c.conditions.find(x => x.kind === 'aura' && x.data?.auraId === a.id);
  if (kept) return durationLabel(kept.duration, nameOf);
  if (a.id.startsWith('stance:')) {
    const st = c.conditions.find(x => x.kind === 'stance' && a.id === `stance:${x.sourceLabel ?? ''}`);
    return `while ${nameOf(c.id)}'s ${st?.sourceLabel ?? ''} ${st?.data?.form ?? 'stance'} lasts`.replace(/\s+/g, ' ');
  }
  return 'its own aura (no clock)';
}

/** The effective defences AND the named terms that built them. The engine has
 *  always assembled each defence from labelled parts (`defenseWithTerms`); the
 *  view used to keep only `.value`, so a seat could read "AC 18" and nothing
 *  about where the 18 came from. Both are published now: `value` for the
 *  number, `terms` for the breakdown the panel opens. Terms are plain
 *  `{label, value, type?}` records — serialisable, and the same shape the
 *  breakdown adapters read. */
function effectiveDefenses(c: Combatant): { values: Record<DefenseKey, number>; terms: Record<DefenseKey, RollTerm[]> } {
  const values = {} as Record<DefenseKey, number>;
  const terms = {} as Record<DefenseKey, RollTerm[]>;
  for (const k of ['ac', 'fort', 'ref', 'will'] as const) {
    const d = defenseWithTerms(c, k, targetDefenseConditionTerms(c, 'melee', true));
    values[k] = d.value;
    terms[k] = d.terms.map(t => ({ label: t.label, value: t.value, ...(t.type ? { type: t.type } : {}) }));
  }
  return { values, terms };
}

export function view(state: EncounterState, forWhom: Side | string): PlayerView {
  const { side, uid } = viewerSide(state, forWhom);
  const nameOf = (id: string) => state.combatants[id]?.name ?? id;
  // 0.8.330 (rVbW4vGDYo5ojsYDCW32): a zone or aura names its maker only where this side can see it (§19 — the cloud is
  // on the map for everyone; who conjured it from the dark is not).
  const seenName = (id: string): string => {
    const c = state.combatants[id];
    if (!c) return 'its maker';
    return c.side === side || (c.status.seenBy.includes(side) && !hiddenFromSide(state, c, side)) ? c.name : 'an unseen creature';
  };
  const turnId = state.turnIndex >= 0 ? state.order[state.turnIndex] ?? null : null;
  const combatants: ViewCombatant[] = [];
  for (const c of Object.values(state.combatants)) {
    if (c.status.removed) continue;
    // Object combatants are invisible to the table — except a TURRET,
    // which takes turns and so must be in the tracker and the feed. Its
    // hit points live on its object; the view reads the wound from there
    // and never the numbers (§19).
    if (c.kind === 'object' && !c.acts) continue;
    const own = c.side === side;
    if (!own && !c.status.seenBy.includes(side)) continue;
    // 0.8.331 (fix-engine-1003): hidden per observer — the side sees what any of its creatures sees.
    if (!own && hiddenFromSide(state, c, side)) continue;
    const obj = c.kind === 'object' ? state.objects[c.id] : null;
    const hpNow = obj ? obj.hp ?? c.hp : c.hp;
    const bloodiedAt = obj ? Math.floor((obj.maxHp ?? c.maxHp) / 2) : c.bloodiedValue;
    const wound: ViewCombatant['wound'] = obj?.destroyed ? 'dead'
      : c.status.dead ? 'dead' : hpNow <= 0 ? 'down' : hpNow <= bloodiedAt ? 'bloodied' : 'healthy';
    const v: ViewCombatant = {
      id: c.id, name: c.name, side: c.side, controller: c.controller, kind: c.kind, pos: { ...c.pos },
      sizeCells: c.sizeCells, size: c.size, level: c.level, groupRole: c.groupRole, role: c.role,
      wound, bloodied: hpNow <= bloodiedAt,
      // S6: a labelled effect ("affected by shade venom") and a restriction ("cannot stand up") show their own
      // words to both sides; a stance shows its name with the "end stance" control (`canEnd`) to its owner.
      conditions: c.conditions.filter(x => own || (!['stance', 'modifier', 'custom'].includes(x.kind) || (x.kind === 'custom' && !!x.data?.label))).map(x => ({
        id: x.id, kind: x.kind, label: x.kind === 'stance' ? `${x.sourceLabel ?? 'stance'} ${x.data?.form ?? 'stance'}` : conditionChipLabel(x),
        // 0.8.331 (tkcI0L0puFQabJEx7g7t #1): a form's own clock is not "stance" — Wild Shape's beast form lasts until the
        // druid changes back (`toggle`); another uncapped shape lasts while it lasts.
        sourceId: x.sourceId, durationLabel: x.kind === 'stance' && x.duration.kind === 'stance' && (x.data?.form ?? 'stance') !== 'stance'
          ? (x.data?.toggle ? 'until you change back' : `while the ${stanceShapeWord(x)} lasts`) : durationLabel(x.duration, nameOf), ...(x.data ? { data: x.data } : {}),
        ...(own && (x.kind === 'stance' || (clockOwnerId(x.duration) === c.id && ownerMayEnd(x.duration))) ? { canEnd: x.kind === 'stance' ? stanceEndCost(c, x) : ownerMayEnd(x.duration)! } : {}),
        // 0.8.353 (O-GEAR2): Hellfire Staff's / Sun Shield's switch ends at its printed price (engine/commands.ts endableEffect).
        ...(own && x.sourceId === c.id && x.data?.retype?.endAs ? { canEnd: x.data.retype.endAs } : {}),
      })),
      marks: { ...c.marks },
      // 0.8.366 (Enr252Ol): the penalty this creature's mark gives when its marker's is not the printed -2 (Mark of
      // Warding: -3) — the words the cards print, the same number the attack term uses (engine/attack.ts).
      ...(c.marks.markedBy && markPenaltyOf(state.combatants[c.marks.markedBy]?.passives.features) !== 2
        ? { markPenalty: markPenaltyOf(state.combatants[c.marks.markedBy]?.passives.features) } : {}),
      designations: { quarryOf: c.designations.quarryOf, cursedBy: [...c.designations.cursedBy], oathOf: c.designations.oathOf, shroudsBy: c.designations.shroudsBy.map(s => ({ ...s })) },
      status: { dying: c.status.dying, dead: c.status.dead, unconscious: isUnconscious(c), hidden: c.status.hidden, stable: c.status.stable, ...(own ? { deathFailures: c.status.deathFailures, ...(deathSavesToDie(c) !== 3 ? { deathSavesToDie: deathSavesToDie(c) } : {}) } : {}), ...(c.status.dying && c.status.dyingConscious ? { dyingConscious: true } : {}), ...(own ? perObserverHidden(state, c, side) : hiddenFromOurs(state, c, side)) },
      reach: c.reach, speed: c.speed, alerted: c.status.alerted, isTurn: turnId === c.id || (!!c.ownerId && actsOnOwnersTurn(c) && turnId === c.ownerId),
      // 0.8.330 (rVbW4vGDYo5ojsYDCW32): and the aura's clock and effect, for the map's hover/tap card.
      auras: c.passives.auras.map(a => ({ id: a.id, label: a.label, radius: a.radius, duration: auraClock(c, a, seenName), does: areaDoes(a.effects, a.activeWhile) })),
      // S7: an owned creature names its owner and how it acts (a seat's bar groups its powers under its name).
      ...(c.ownerId ? { ownerId: c.ownerId, companion: { kind: c.companion?.kind ?? 'summon', acts: actsOnOwnersTurn(c) ? 'ownersTurn' as const : 'ownTurn' as const, ...(c.companion?.label ? { label: c.companion.label } : {}) } } : {}),
    };
    if (state.initiative[c.id] != null && state.order.includes(c.id)) v.initiative = state.initiative[c.id];
    // 0.8.317 (round 2): how far up it is — both sides see a flyer in the air.
    if ((c.altitude ?? 0) > 0) v.altitude = c.altitude;
    // 0.8.351 (O-FLOW-UX, U-FLOW's "temp HP shows only on your own side"): temporary hit points show on the other side
    // too — the log already names the amount ("gains 7 temporary hit points"); the hit points themselves stay hidden.
    if (!own && (c.tempHp ?? 0) > 0) v.tempHp = c.tempHp;
    if (own) {
      // 0.8.317 (round 2): the fly speed it has now (the sheet's or a power's) — the seat's climb and dive controls.
      { const fly = flySpeedOf(c); if (fly > 0) v.flySpeed = fly; }
      // 0.8.353 (O-ITEMS2, plan decision 11): how it sees in dim light and darkness — the map shades by the party's best.
      { const vision = visionOf(c); if (vision !== 'normal') v.vision = vision; }
      // 0.8.317 (round 2, review): what this creature keeps up by sustaining — the delve had no Sustain control, so a
      // seat's sustained zone, grab or levitation lapsed after one turn whatever the card said.
      {
        const out: NonNullable<ViewCombatant['sustainables']> = [];
        const useLabels = new Set<string>();
        for (const z of state.zones) if (z.ownerId === c.id && z.duration.kind === 'sustain') out.push({ effectId: z.id, label: z.label, action: z.duration.action, sustained: z.duration.lastSustainedRound === state.round, ...(z.sustainAlt?.length ? { alts: z.sustainAlt.map(a => a.action) } : {}) });
        for (const cj of state.conjurations) if (cj.ownerId === c.id && cj.duration.kind === 'sustain') out.push({ effectId: cj.id, label: cj.label, action: cj.duration.action, sustained: cj.duration.lastSustainedRound === state.round });
        for (const holder of Object.values(state.combatants)) {
          if (holder.status.dead || holder.status.removed) continue;
          for (const x of holder.conditions) {
            if (x.duration.kind !== 'sustain' || x.duration.ownerId !== c.id) continue;
            // 0.8.353 (O-GRAMMAR-D): a use's effects on the sustain clock are kept by one sustain — listed once, by the card.
            if (x.sourceLabel && x.kind !== 'hover') { if (useLabels.has(x.sourceLabel)) continue; useLabels.add(x.sourceLabel); }
            const rise = x.kind === 'hover' ? x.data?.sustainRise : undefined;
            out.push({ effectId: x.id, label: x.sourceLabel ?? CONDITION_LABELS[x.kind] ?? x.kind, action: x.duration.action, sustained: x.duration.lastSustainedRound === state.round,
              ...(rise ? { rise, altitude: Math.max(0, holder.altitude ?? 0), ...(x.data?.altitudeLimit != null ? { limit: x.data.altitudeLimit } : {}) } : {}) });
          }
        }
        if (out.length) v.sustainables = out;
      }
      v.hp = c.hp; v.maxHp = c.maxHp; v.tempHp = c.tempHp; v.surges = c.surges; v.surgeValue = c.surgeValue;
      v.surgesPerDay = c.surgesPerDay;
      // pass69: a dismissed animal companion is off the board and has no row of
      // its own, so the owner carries the button. The source reasons come from
      // the same predicate `propose` uses; the action cost is added here.
      const dismissed = dismissedCompanionsOf(state, c.id);
      if (dismissed.length) {
        const cannotAct = whyCannotAct(c);
        const noMinor = state.phase === 'exploration' ? null
          : turnId !== c.id ? 'not your turn'
          : c.actions.minor <= 0 ? 'no minor action left' : null;
        v.dismissedCompanions = dismissed.map(pet => {
          const why = whyCannotRecall(state, c, pet) ?? cannotAct ?? noMinor;
          return {
            id: pet.id, label: pet.companion?.label ?? pet.name,
            costLabel: state.phase === 'exploration' ? '1 surge' : 'minor action, 1 surge',
            canRecall: !why, ...(why ? { whyNot: why } : {}),
          };
        });
      }
      v.className = c.className ?? null;
      v.characterId = c.characterId ?? null;
      v.actions = structuredClone(c.actions);
      // 0.8.370 (IAUOuRYM — a user's revenant, two move actions while conscious at 0 hit points or fewer: "Shift uses
      // up all move actions instead of just one"). A shift's budget is exactly its squares, so the engine keeps the move
      // it paid for as `moveInProgress` with 0 squares left (a walk taken to its full speed the same). Nothing can
      // continue such a move — the next one opens a new move action — but the seat read it as THE move budget: the hero
      // card said "Move 0 left" and the drag preview painted every square over budget while a second move action was
      // still in hand. With another move action to take, a move with no squares left is not in progress for the seat.
      // With none, it stays: the next drag would cost the standard action or be refused, and a seat with no engine of
      // its own (a guest at a table) has only the preview's over-budget squares to tell it so.
      if (v.actions.moveInProgress && v.actions.moveInProgress.remaining <= 0 && v.actions.move > 0) v.actions.moveInProgress = null;
      // S3 (heal.secondWind): the budget above says what is LEFT; this says what Second Wind takes out
      // of it. A seat has no engine and cannot read `Passives`, so the bar could only guess — and a
      // fixed guess is wrong for one of the two populations (an ordinary hero pays a standard, a dwarf a
      // minor). Same function the engine charges with, so the two cannot drift.
      v.secondWindAction = secondWindCost(c);
      // Update 1 (S4): a card errata RETIRED is not on anyone's bar; a granted card carries the clock
      // that keeps it there; an augmentable card carries its printed tiers so the seat can pick one.
      v.powers = c.powers.filter(p => p.def.usage.kind !== 'removed').map(p => {
        const clock = p.grantedBy ? c.conditions.find(x => x.id === p.grantedBy) : null;
        return {
          // 0.8.327: a version of a power another version already spent reads as expended too.
          id: p.def.id, name: p.def.name, usage: p.def.usage as PowerUsage,
          expended: p.expended || (!!p.def.variantGroup && c.powers.some(o => o !== p && o.expended && o.def.variantGroup === p.def.variantGroup)) || !!chosenAgainst(c, p.def),
          ...(p.usesLeft != null ? { usesLeft: p.usesLeft } : {}),
          action: p.def.action, kind: p.def.kind, ...usableNow(state, c, p),
          // `count: 0` is a card that targets nobody (no printed Target line, no attack): the seat is shown no
          // target spec at all, so the bar's verb is "Use" and the Targets panel never opens for it.
          // 0.8.317 (E1): a weapon ranged card at the held weapon's distances (a longbow's 20/40), as the attack measures.
          area: weaponRangedArea(p.def.area, c.weapon), ...(p.def.targets.count === 0 ? {} : { targets: p.def.targets }),
          ...(p.def.attack ? { vs: p.def.attack.vs, attackBonus: p.def.attack.bonus, ...(p.def.attackParts ? { attackParts: p.def.attackParts } : {}) } : {}),
          keywords: [...p.def.keywords],
          // 0.8.331 (5q7iSrscb83CUyYVhOXR #15): a basic attack NAMES the weapon it is made with, and lists both
          // hands when each holds a weapon that can make it (the seat picks with `AttackOptions.weapon`).
          ...basicWeaponView(c, p.def),
          // 0.8.342 (round 2 — Deft Strike): a "Melee or Ranged weapon" card with both halves in hand lists them, for the seat
          // to name one (`AttackOptions.mode`).
          ...((): { attackModes?: ReturnType<typeof attackModeOptions> } => { const m = attackModeOptions(c, p.def); return m.length ? { attackModes: m } : {}; })(),
          // 0.8.351 (O-WEAPONS): a card's damage-type choice, and an item's damage-type switch (viewRetype.ts).
          ...damageTypeChoiceView(p.def), ...retypeSwitchView(c, p.def),
          ...(p.def.granted ? { granted: true } : {}),
          ...(clock ? { grantedLabel: durationLabel(clock.duration, nameOf) } : {}),
          // 0.8.330 (Battlemind aspects): and the augmentations a stance grants it, named by the granting card.
          ...((): { augments?: Array<{ cost: number; from?: string }> } => {
            const list: Array<{ cost: number; from?: string }> = [
              // 0.8.349 (D-ITEMS): withheld after a regained use that "cannot augment it again during this encounter".
              ...(c.history.noAugmentThisEncounter?.includes(p.def.id) ? [] : (p.def.augments ?? []).map(a => ({ cost: a.cost }))),
              ...grantedAugmentsFor(c, p.def).map(g => ({ cost: g.cost, from: g.from })),
            ];
            return list.length ? { augments: list } : {};
          })(),
          ...(p.def.poolCost != null ? { poolCost: p.def.poolCost } : {}),
          ...(p.def.chargeOnly && p.def.charge !== 'required' ? { chargeOnly: true } : {}),
          // 0.8.353 (O-FLIGHT-C): a card that flies its own user — the seat's height chip aims it.
          ...((): { ownFlight?: number } => { const n = ownFlightSquares(p.def); return n > 0 ? { ownFlight: n } : {}; })(),
          // 0.8.348 (F-CONJ): the square pick, the conjurations it may be made from, a follow-up card's own rule.
          ...conjurationPowerView(state, c, p.def),
          // 0.8.351 (T-WALLS): the card lays a zone, a wall or a conjuration whoever is in its area.
          ...laysAreaView(p.def),
        };
      });
      if (c.usage.pools) v.pools = { ...c.usage.pools };
      if (c.usage.poolMax) v.poolMax = { ...c.usage.poolMax };
      v.itemDailies = { used: c.usage.itemDailiesUsed, allowed: itemDailyAllowance(c.level, c.usage.milestones) };
      v.defenses = { ...c.defenses };
      const eff = effectiveDefenses(c);
      v.effectiveDefenses = eff.values;
      v.defenseTerms = eff.terms;
      // 0.8.351 (F-MISC): the standing misc numbers the table set, for the hero card's line.
      { const misc = normalizeMiscDefense(c.miscDefense); if (Object.keys(misc).length) v.miscDefense = misc; }
      if (c.consumables) v.consumables = c.consumables.map(x => ({ ...x }));
      // 0.8.314: the hands the engine judges every wielding requirement against, so the seat can show the table's
      // grip beside the sheet's and a refused swap stops looking like a broken card.
      v.hands = { main: c.weapon?.name ?? null, off: c.offHand?.name ?? null, ...(c.weapon?.twoHanded ? { mainTwoHanded: true } : {}), ...(!c.weapon?.twoHanded && mainHeldInBothHands(c) ? { twoHandGrip: true } : {}) };
      const manual = c.modifiers.filter(m => m.predicate.kind === 'manual');
      if (manual.length) v.modifiers = structuredClone(manual);
    }
    combatants.push(v);
  }
  const decisions = state.pendingDecisions.filter(d => {
    const c = state.combatants[d.forId];
    if (!c) return false;
    if (uid) return c.controller === `player:${uid}` || (uid === 'host' && c.controller === 'host');
    return c.side === side;
  });
  return {
    phase: state.phase,
    round: state.round,
    turnId,
    order: state.order.filter(id => { const c = state.combatants[id]; return c && (c.side === side || c.status.seenBy.includes(side)); }),
    explorationTicks: state.explorationTicks,
    combatants,
    // 0.8.330 (rVbW4vGDYo5ojsYDCW32 — "would be nice if cloud of darkness (or other zones/auras) was visually
    // apparent on the map … please add hover-over source and duration"): the zone's card for the map — the power that
    // made it, its maker (by name only where this side can see the maker), its clock as the engine keeps it, and what
    // the engine does with it.
    zones: state.zones.map(z => {
      const owner = state.combatants[z.ownerId];
      const source = (z.sourcePowerId ? owner?.powers.find(p => p.def.id === z.sourcePowerId)?.def.name : null) ?? null;
      return {
        id: z.id, label: z.label, cells: [...z.cells], ownerId: z.ownerId,
        ownerName: seenName(z.ownerId), ...(source ? { source } : {}),
        duration: durationLabel(z.duration, seenName), does: areaDoes(z.effects),
        // 0.8.331: what the map's sight shading needs to see a cloud the way the engine does (`TerrainZone`).
        ...(z.effects.blocksSight ? { blocksSight: true as const } : {}),
        ...(z.effects.totalConcealment ? { totalConcealment: true as const } : {}),
        ...(z.effects.exceptOwner ? { exceptOwner: true as const } : {}),
        ...(z.band ? { band: { ...z.band } } : {}),
        // 0.8.353 (O-ITEMS2, plan decision 11): the zone's light, for the map's light shading (lightVision1106.ts).
        ...(z.effects.light ? { light: z.effects.light } : {}),
      };
    }),
    // S7: every conjuration, with the owner's side told how it may be moved and dismissed.
    conjurations: state.conjurations.map(cj => {
      const ownerC = state.combatants[cj.ownerId];
      const mine = !!ownerC && ownerC.side === side;
      const cost = cj.endAs ?? (clockOwnerId(cj.duration) === cj.ownerId ? ownerMayEnd(cj.duration) : null) ?? (cj.duration.kind === 'sustain' ? 'free' as const : null);
      // The control is offered only when the owner could pay it now (its turn, an action left — a standard or a
      // move stands in for a minor), so the chip is never live with nothing to spend (the matrix's finding).
      const ac = ownerC?.actions;
      const canPay = !!ac && !!cost && (cost === 'free' || (turnId === cj.ownerId && (cost === 'minor' ? ac.minor > 0 || ac.move > 0 || ac.standard > 0 : ac.standard > 0)));
      const endAs = canPay ? cost : null;
      return {
        id: cj.id, label: cj.label, cells: [...cj.cells], ownerId: cj.ownerId,
        ...(cj.companion ? { companion: cj.companion } : {}),
        ...(cj.attackable ? { attackable: true } : {}),
        ...(mine && cj.move ? { canMove: { ...cj.move } } : {}),
        ...(mine && endAs ? { canEnd: endAs } : {}),
        ...(cj.sourcePowerId ? { sourcePowerId: cj.sourcePowerId } : {}),
        // 0.8.348 (F-CONJ): what it fires at its owner's next turn; whose powers it is an origin square for.
        ...(cj.thenUse ? { thenUse: cj.thenUse.power } : {}), ...(cj.originFor ? { originFor: cj.originFor.label } : {}),
        // 0.8.351 (O-CONJ-B): it sees for its owner; to the owner's side, it can be expended for a benefit now.
        ...(cj.seesFrom ? { seesFrom: true as const } : {}),
        ...(mine && cj.expend && turnId === cj.ownerId && (cj.expend.benefits.length > (cj.expendedBenefits?.length ?? 0)) ? { canExpend: true as const } : {}),
      };
    }),
    objects: Object.values(state.objects).filter(o => !o.hidden).map(o => {
      // A turret is an enemy's own thing: the party may read its wound
      // state, never its hit points or defences (§19). The Ward-stone is
      // unchanged (an objective the party is told the size of).
      const spoilerSafe = o.trap?.trigger === 'initiative' && side === 'party';
      const wound = o.hp != null && o.maxHp
        ? (o.destroyed || o.hp <= 0 ? 'down' as const : o.hp <= o.maxHp / 2 ? 'bloodied' as const : 'healthy' as const)
        : undefined;
      return {
        id: o.id, kind: o.kind, label: o.label, cells: o.cells.map(c => ({ ...c })), destroyed: o.destroyed,
        ...(o.hp != null && !spoilerSafe ? { hp: o.hp, maxHp: o.maxHp } : {}),
        ...(wound ? { wound } : {}),
        ...(o.hp != null ? { attackable: !o.destroyed } : {}),
        ...(o.trap ? { armed: !!o.trap.armed && !o.destroyed } : {}),
        // 0.8.351 (lane O-GEN): a delve objective — whether it has been used (the seat's Use button reads it).
        ...(o.data?.objective ? { objective: String(o.data.objective), used: o.data.used === true } : {}),
      };
    }),
    battlefield: {
      width: state.battlefield.width, height: state.battlefield.height,
      blocked: [...state.battlefield.blocked], difficult: [...state.battlefield.difficult], hazard: [...state.battlefield.hazard],
      cover: [...state.battlefield.cover], superiorCover: [...state.battlefield.superiorCover],
      ...(state.battlefield.walls ? { walls: state.battlefield.walls.map(w => ({ a: { ...w.a }, b: { ...w.b } })) } : {}),
      ...(state.battlefield.concealment ? { concealment: [...state.battlefield.concealment] } : {}),
      ...(state.battlefield.totalConcealment ? { totalConcealment: [...state.battlefield.totalConcealment] } : {}),
      // 0.8.353 (O-ITEMS2, plan decision 11): the map's own light layer.
      ...(state.battlefield.dimLight?.length ? { dimLight: [...state.battlefield.dimLight] } : {}),
      ...(state.battlefield.darkness?.length ? { darkness: [...state.battlefield.darkness] } : {}),
      ...(state.battlefield.elevation ? { elevation: { ...state.battlefield.elevation } } : {}),
      // 0.8.353 (O-FLOW-UX2, generator v15): the map's fog banks, for the map's sight shading and its card.
      ...(state.battlefield.fogBanks?.length ? { fogBanks: state.battlefield.fogBanks.map(f => ({ cells: [...f.cells], ...(f.band ? { band: { ...f.band } } : {}) })) } : {}),
      doors: state.battlefield.doors.map(d => ({ ...d, cells: d.cells.map(c => ({ ...c })) })),
      rooms: state.battlefield.rooms.map(r => ({ id: r.id, status: r.status })),
    },
    decisions,
    outcome: state.outcome,
    // 0.8.353 (T-LOOT): the run's loot list is the party's to read.
    ...(side === 'party' && state.loot?.length ? { loot: lootView(state) } : {}),
    history: {
      roomsCleared: [...state.history.thisEncounter.roomsCleared],
      surgesSpent: state.history.thisEncounter.surgesSpent,
      knockouts: state.history.thisEncounter.knockouts,
    },
    // 0.8.349 (U-ROUTE): enemies this side has seen that are now hidden from every one of its living creatures — gone
    // from `combatants`, but the side watched them slip away, so its seats may still Search.
    ...((): { lostToHiding?: number } => {
      const n = Object.values(state.combatants).filter(c => c.side !== side && c.kind !== 'object' && !c.status.dead && !c.status.removed
        && c.status.seenBy.includes(side) && hiddenFromSide(state, c, side)).length;
      return n ? { lostToHiding: n } : {};
    })(),
    // 0.8.351 (V-SIGHT-SEAT): the fight's creatures this side does not see, by id only, so a seat can keep their tokens
    // off its own map (`seatVisibility.ts`) where the shared token flag is not the engine's to write (a campaign table).
    ...((): { unseenIds?: CombatantId[] } => {
      const placed = new Set(combatants.map(c => c.id));
      const ids = Object.values(state.combatants)
        .filter(c => c.side !== side && !c.status.removed && !(c.kind === 'object' && !c.acts) && !placed.has(c.id))
        .map(c => c.id).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      return ids.length ? { unseenIds: ids } : {};
    })(),
    // 0.8.351 (O-ROUTE-UX): the squares this side's creature on its turn would provoke by leaving (foes it sees only).
    ...((): { threatened?: NonNullable<PlayerView['threatened']> } => {
      const th = threatenedSquares(state, side);
      // 0.8.353 (O-FLOW-UX2): a Large hero's whole footprint, and the squares a SHIFT provokes from (`shiftCells`).
      return th ? { threatened: { moverId: th.moverId, cells: th.cells.map(c => ({ x: c.x, y: c.y, by: [...c.by] })),
        ...(th.shiftCells ? { shiftCells: th.shiftCells.map(c => ({ x: c.x, y: c.y, by: [...c.by] })) } : {}) } } : {};
    })(),
    version: state.version,
  };
}

export { has };

/** 0.8.331 (5q7iSrscb83CUyYVhOXR #15 — "not sure how to designate which weapon i'm using (crossbow/dagger setup
 *  for RBAs)"): a hero's basic attack names the weapon it will be made with (the card as the hands bind it), and — when
 *  both hands hold a weapon that can make it — lists the two, for the seat to pick with `AttackOptions.weapon`. Nothing
 *  for any other card, or a card that names no weapon. */
function basicWeaponView(c: Combatant, def: PowerDef): { weapon?: string; weaponHand?: 'main' | 'offHand'; weaponChoices?: Array<{ hand: 'main' | 'offHand'; name: string }> } {
  if (!def.basic || c.kind !== 'pc' || !(def.attack?.weapon || def.keywords.includes('weapon'))) return {};
  const hands = basicAttackHands(c, def.basic);
  if (!hands.length) return {};
  const bound = def.attack?.hand === 'offHand' ? hands.find(h => h.hand === 'offHand') : hands[0];
  return {
    // The hand too: two weapons of one name (two daggers) are told apart only by it.
    ...(bound ? { weapon: bound.weapon.name, weaponHand: bound.hand } : {}),
    ...(hands.length > 1 ? { weaponChoices: hands.map(h => ({ hand: h.hand, name: h.weapon.name })) } : {}),
  };
}
