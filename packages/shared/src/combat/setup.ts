/**
 * createEncounter — turn an EncounterSetup into the initial EncounterState.
 *
 * Deterministic and pure. Ids are validated (non-integer-like). Every
 * combatant gets the full bookkeeping shape so the rest of the engine
 * never checks for missing fields.
 */

import type {
  AbilityKey, AreaSpec, Battlefield, Combatant, CombatantSetup, CreatureSize, DefenseKey, EncounterSetup, EncounterState,
  EncounterObject, Modifier, MonsterSetup, Passives, PcSetup, PowerDef, PowerInstance, Side, WeaponInfo,
} from './types.js';
import { applyStandingUses1106 } from './engine/standingUses1106.js';

export const SIZE_CELLS: Record<CreatureSize, number> = {
  tiny: 1, small: 1, medium: 1, large: 2, huge: 3, gargantuan: 4,
};

/** 3 (Session F): `Combatant.acts` — turret traps take turns. */
/** Bump on ANY change to engine semantics that alters a replay (ids, dice
 *  order, which conditions land): the server's replay-verify treats an
 *  older record as `unavailable` and falls back to the tuple cross-check
 *  instead of REJECTING it. 0.8.248 changed reaction resolution without a
 *  bump and every W36 gauntlet recorded before it failed to submit. */
// 18: post-attack immediate reactions and serializable movement continuations (code-first compiler increment).
// 19: explicit trigger phase filtering for resolved-hit condition riders.
// 48: minion damage notifies living takesDamage observers after death; damageTaken is explicit.
// 50: serialized paid terminal death responses; nonminion death precedes ordinary damage observers; cleanup waits for outer continuation.
// 51: player-selected nested attack continuation; initial/LoE-aware standing occupancy and removal cleanup; target enemy predicate.
// 53: authoritative implement selection; selected-mode weapon requirements; hired own-turn payer; source shared-move credits and repeated-OA continuation; explicit beast surge resources/refill.
// 54 (pass56): companion OA owner payments, active-turn opportunity allowance, stale/default OA resume, and ThreateningReach melee basic attacks alter replay behavior.
// 55 (pass57): shared movement uses common companion command state: Ranger positive sight across room labels and Sentinel occupied-square range 20 inclusive.
// 59 (pass67): serial table-selected forced-move riders; dormant/occluded aura exclusion; Full Discipline round/action-point accounting; exact Sneak Attack weapon dispatch.
// Live line note (main, schema 18, bug wave 2026-09-08), kept for continuity — main's numbering is independent of this branch's own 18 above: Twin Strike requires two melee weapons in melee mode OR a ranged weapon in ranged mode. The engine text fallback preserves the alternative and legality checks the selected weapon, so a ranged label cannot bypass the melee requirement. That behaviour is carried into this tree by compilePcPower.ts and is subsumed by schema 60.
export const ENGINE_SCHEMA = 111 as const; // 111 (0.8.367, 2026-12-12 - lanes S, N and C; see ENGINE-SEMANTICS.md 0.8.367): the Summoning keyword (summons end with the encounter, move on the summoner's minor action once a round when the card prints no move command, commands need line of effect, minor-action commands once a round, half the bloodied value when no surge is left, placement judged within range; 'or' commands split; creature sentences are the creature's own); a card with a Primary Target and no attack of its own attacks the Secondary Target, and an Effect opening 'The primary target' is applied before the attack roll; DamageApplied.intake carries steps[] with each reduction's reason; a monster at 0 hit points that is not dead takes no turns; a mark's sourceLabel names its marker and feature; a combatant may be seated at an altitude. // 110 (0.8.366, 2026-12-12 - lanes A, D, R and F1; see ENGINE-SEMANTICS.md 0.8.366): in table mode a Move in mode fly for a creature with no fly speed is budgeted at walk speed (a move action) with an info note, the delve unchanged; a table carry-in duration of 'none' is permanent and end/start of next turn carry an explicit ownerId; new host/seat command Place (a creature is put on a free square by hand: no action, no provoke, no triggers; a seat only its own creature and never on its own turn) with the event PlacedByHand; the flankedByOwner and flankingOwnersAlly move-head checks count a partner only if it is not an object and canFlank (not dead, removed, unconscious, dazed, stunned, dominated, surprised, helpless, petrified or blinded); a marked creature's view carries markPenalty when its marker's mark penalty is not 2 (Mark of Warding) and the attack term reads markPenaltyOf(the marker's flags); the armor-infusion opener is a no-play-effect note. THE SERVER MUST BE DEPLOYED WITH EVERY BUMP (scripts/check-api-engine-schema.mjs). // 109 (0.8.365, 2026-12-07 - lanes Z, Z2, Z3, R2, TA, TB, K2 and F; see ENGINE-SEMANTICS.md 0.8.365): zone sentences read by kind (zoneKinds1206: own lines and owner/occupant actions lifted out, scoped clauses no longer applied to everyone); zone grants on a 'while zoneStands' clock with a zone predicate, only / noEnter / noLeave / noTeleportIn / noForcedIn / stopOnEnter / onEndMove / leaveSquareSave / coverThrough / edge costs / noCharge / ignoreTerrain (zoneGaps1206, zoneEngine1206, zoneHolds1206); a zone's actions are engine powers while it stands and its events are answered from the trigger passes (zoneActs1206, zoneEvents1206); 'the next attack against the target from one of your allies' is an allyHits grant on the target, a next-attack +N is one use, '+N equal to your X modifier' reads the owner's scores, 'you and your allies' lays once on the hero and once on every ally; delaying ends what the delayer sustains and its effects and end-of-turn zones that help its side (RC p.241), and a delayed turn not taken before its initiative comes up again is lost with a note; a negated clause lays no condition, 'if you do so and the attack misses' is the user's miss, a trigger on the hero's own attack that names a defense filters on it. THE SERVER MUST BE DEPLOYED WITH EVERY BUMP (scripts/check-api-engine-schema.mjs). // 108 (0.8.363, 2026-12-05 - lanes E, P and T2; see ENGINE-SEMANTICS.md 0.8.363): conscious-while-dying extra actions are per feat (Death's Quickening + Ghostly Vitality) and the daze chip drops after Superior Will's save; a chosen power carries the beast form keyword while its owner is in beast form (keywordsInBeastForm, Fluid Form); a hybrid's class trigger is scoped to that class's powers and paragon path ($paragonpath), Marked Scourge's ability-modifier damage on the first hit each round; a subject-first level tier swaps only the amount (applyLevelScaling); parseZoneText accepts "their turns"; temporary hit points "equal to 3 + one-half your level" and a heal "if you are bloodied"; zones read by the kind of sentence (zoneMoments1205: onOwnerStartTurn / onOwnerEndTurn, ownerTickNext, oncePerRound's shared receipt, event-led / origin-square / single-target sentences not ticked, "passing through" = entering, a damage-type list is one amount). THE SERVER MUST BE DEPLOYED WITH EVERY BUMP (scripts/check-api-engine-schema.mjs). // 107 (0.8.362, 2026-11-29 - two engine lanes; see ENGINE-SEMANTICS.md 0.8.362): a power regained when its target drops (regainOnDrop1129); a teleport out of a square as a trigger head; a stand-in for a granted basic attack in a reaction window (basicWith); every card move starts a fresh move record (history.lastMovePath); optionalKeywords; a feat's Power Usage / emptied Special on a seated card; conscious-while-dying extra actions, insubstantial at 0 hp or fewer, a standing resistance with a self-state predicate, Superior Will's start-of-turn save; an owned companion's granted action (Combined Attack); a charge with a teleport leg (Charge.teleport). THE SERVER MUST BE DEPLOYED WITH EVERY BUMP (scripts/check-api-engine-schema.mjs). // 106 (0.8.361, 2026-11-19 - see ENGINE-SEMANTICS.md 0.8.361): a Target tier that ADDS a creature adds to the count (Hand of Radiance: three, four from level 21; compilePcPower targetsFrom); a beast form is never left free (defaultBeastFormEnd prices a toggle form too, stanceEndCost asks it when a card is found). THE SERVER MUST BE DEPLOYED WITH EVERY BUMP (scripts/check-api-engine-schema.mjs). // 105 (0.8.359, 2026-11-12 - three tickets and what they led to; see ENGINE-SEMANTICS.md 0.8.359): a standing answer read before its event (a quiet charge: chargeQuietSource / quietChargeBy; a condition laid in another's place: swapCondition / conditionSwapBy, from addCondition); the rattling keyword (attackPenalty.ifTrained / unlessImmune / label; RATTLING_EFFECT on a rattling card's damage); isBasic and Predicate 'basic' read basicKindOf (a card usable as a basic attack anywhere is one); trait fourDeathSaves (deathSavesToDie); a used card emits NotAutomated only for a note with a play effect; the boots' charge card answers no charged event. // 104 (0.8.358, 2026-11-12 - two tickets and Update 2 continued; see ENGINE-SEMANTICS.md 0.8.358): Track G, G-j - what occasioned an attack (FrameOpts.viaFeature / grantedBy / grantClass on the attack's facts; filters attackVia, grantTargetAdjacent, grantedByOwner, grantClass; Predicate attackVia; event grantsAttack, fired to the granter before a granted swing); a granted swing carries its own one-use bonuses (usePower.carries, laid on the swinger - Commander's Strike's damage bonus had landed after the swing); for 'one of your allies' the first ally who CAN make the swing takes it, and a seat with several is asked (a chooseEffect window where there was none). // 103 (0.8.357, 2026-11-11 - Update 2, one large release; see ENGINE-SEMANTICS.md 0.8.357): Track G batches 2-4 - an attack's facts kept by attack id and laid under what it causes (EncounterState.attackFacts; events movesCreature, strikerDamage; attackId on selfKills and the drops; damageTypes on the owner's hit, damageDealt on the final miss, firstRoll on afterAttack; filters strikerFeature, noMissDamage, firstRoll, damageAtLeast); a heal's level factor is added (Dark One's Blessing gave nothing); a subject-less save in an answer to an effect landing on the user is the user's; who triggeringEnemy; 'that power is not expended' with no power named is the triggering power; damage a miss's answer deals to the creature missed spares a minion. // 102 (0.8.356, 2026-11-11 - Update 2, the rest of the plan; see ENGINE-SEMANTICS.md 0.8.356): a hero sits down with a card's uses already spent (PcSetup.powerUsesSpent); Defensive Advantage judged (Predicate self.advantageOver, EvalContext.defending); Track G batch 1 - the owner's own attack dealing damage, the die (filter naturalAtLeast; rollNatural on hit/crit/missed/afterAttack), the miss behind 'if/after', the owner's forced move (filter forcedKind; movedBy/forcedKind/attackId on forcedMoved). // 101 (0.8.355, 2026-11-11 - Update 2 wave 1; see ENGINE-SEMANTICS.md 0.8.355): a choice among a shared-use group's powers holds for the day (PowerDef.groupChoice, Combatant.usage.chosen, PcSetup.groupChoices) - a Mage's prepared encounter spell stays prepared across a short rest. // 100 (0.8.354, 2026-11-11 - worked on main, no lanes; see ENGINE-SEMANTICS.md 0.8.354): an attack named by its keyword in a trigger head is a filter (A0vY2cyi); a by-hand shift/move/teleport opens the mover's own destination window and may be left untaken, a positional mover pick that finds nobody says so (fOfPtIzf, GQ5gH05C, 2C31qrIH); Blurred Step answers the finished shift as a seat's free action (FNoUBLfW); a squeezing creature's space is the narrowed one - squeezedFrom / sizeCells, movingBody / narrowBody (gHvMLTF6); the attack catch-all keeps only heads that say a creature attacks the owner, attackMade with kind/keyword, onlyActor for the power's target, two-event shifts-or-attacks heads, the keyword rider on the hit before it (riuKjlpJ); a spellbook pair's refusal words and view.usable following a shared-use group (uUt8YDIx); the follower's gap (riuKjlpJ #2).
// 99 (0.8.353, 2026-11-06 — the third everything release, 44 lanes; see ENGINE-SEMANTICS.md "0.8.353 — <lane>" sections): granted moves/shifts offered to the mover's seat, every mover asked, the engine's own square sensible, Blurred Step beside the destination (T-ALLYSHIFT); counted target lines + 'within N of each other' + two-rolls-higher (T-TARGET); monster own-attack heads (T-MONSTER-TRIG); swarm rules + every occupant checked (T-STACK); loot commands AddLoot/GiveLoot/EquipLoot/KeepLoot (T-LOOT); walks re-checked after interrupts, melee LOE on corner lines (walled shared edge blocks), stand-up/teleport-departure/in-use windows park, declined seat once per move (T-LOE2); damage-reducing reactions before the damage, Kensei weapon picks, repeat chains, Unyielding Avalanche (T-FIGHTER15); dead creatures' sustained clocks end at their would-be turn, squeeze ends only on free footprints (T-ENGINE-MISC); patrol hearing/glimpse, Large squeeze, holdOpenAfterFinale, loot ids (O-GEN2); Sustain moves/repeats/requirements, persist-only sustains (O-GRAMMAR-D); row bodies, zones, leave-zone hooks, standing bonuses, window qualifiers, granted saves (O-GRAMMAR-E); dice picks, exploding dice, partial-dice + ally's-roll rerolls, check windows, reroll riders (O-REROLL-C/-D); conjuration attack rolls, tentacles, keybearers, fragment senses (O-CONJ-D); provoke heads, shift-is-a-move, monster move heads (O-MOVE-HEADS); pausable falls, Hop Down, climbs that wait for the OA, aimed heights (O-FLIGHT-C); leader uses, event-driven extra uses, initiative re-sorts (O-LEADERS2); superior implements per implement, weapon grants on swap, gauntlet riders, ally surge asks (O-GEAR2); light/vision layer, item daily budget by tier (O-ITEMS2); pickRules sight, trigger-target rules, granted ranged swings provoke, Fearless Rescue surge (T-WARLORD-C); brain zone pricing, swing bonuses to the swinger (T-RULES2); walls laid by the brain, per-square wall HP, wall heights, obscured tiers (T-WALLS2); Weapon lines (T-WEAPONLINE); prepared poisons + tier caps (B-HYB3); 2[W] basic attacks from 21st (B-HBW3); table carry, heal sentences, move checks (V-CTABLE2); Sun domain, implement ranking (B-RULES4); Search bounded by walls, generator v15 (O-FLOW-UX2).
// 97 (0.8.348, 2026-11-04 — the everything release, 27 lanes; see ENGINE-SEMANTICS.md "0.8.348 — <lane>" sections): startOfEncounter fires (D-RUNS); directed companion swings aim at the triggering enemy; "one creature" heals may target the user; revenant Unnatural Vitality (conscious while dying) and weapon-and-implement reach (D-TRAITS); the roll reveal's ally rerolls, reroll bonuses and damage rerolls (D-REROLL); flight per the Rules Compendium — no keep-moving fall, Move.altitude, clumsy/altitude-limit, flying predicates (F-ALT); conjurations placed by square, bursting at the owner's next turn with a paid augment, origin squares (F-CONJ); brain threat checks on the engine's OA rules, Search, interrupts on walked steps, burst re-judge after interrupts, hidden per observer (D-SIGHT); psionic item augments, Ring of the Radiant Storm roll-twice, the extended-rest clock (D-ITEMS); versatile grip, surge-option cards, Chromatic Orb typing, damage retype (D-WEAPONS); action-point features, Strength in Numbers, Never Again as a death ward, ally choices at the ally's seat (D-LEADERS); generator v12 patrols, follower trail (G-GEN); beast-form exit priced, allies' drops as kills, roll tables rolled, judged save/speed/initiative switches, 'must be active' fails closed, forced-move destinations (D-GRAMMAR); non-proficient armor penalties on the seat (B-RULES). REPLAY CONSEQUENCE: dice join the rng stream in a different order (rerolls, roll-twice, falls), windows open that never opened (reveal offers, revenant choice, conjuration augments, altitude), and monster on-kill triggers fire when a hero drops to dying — schema-96 records are refused for resume and at submission, never rewritten. // 96 (0.8.345, 2026-10-20 — a user's gevuCris0QYNarfiORF6 (Deft Strike across a wall), see ENGINE-SEMANTICS.md "0.8.345"): a "Melee or Ranged weapon" card bound to its melee half whose own pre-attack move ends out of melee reach is re-bound to its RANGED half (the thrown weapon in hand, or the hand's own ranged weapon) when that half reaches the target from where the move ended (`runBefore`), instead of losing the attack. REPLAY CONSEQUENCE: a schema-95 record whose Deft Strike was lost after its move now attacks (its rolls join the rng stream) — its commands no longer resolve the same. Schema 95 records are refused for resume and at submission, never rewritten. // 95 (0.8.344, 2026-10-16 — a user's SsOeLwRvZhOICiNhVotn, one lane, see ENGINE-SEMANTICS.md "0.8.344"): "You gain a +N bonus to the attack roll" after "You miss with an attack" is `addToRoll` on the missed roll (Insightful Riposte); a card's "Stealth check to become hidden" is `skillCheck.hide` run by `makeHideCheck` (moved to movement.ts; `anyCover` for "if you have any cover or any concealment" and for a `cunningSneak` owner), with `history.hidAfterAttack` keeping the card's hiding past its own attack's reveal; `ModifierApplies 'critDamage'` + `Modifier.perEnhancement` (Ring of Giants, critical hits only); a charge's "1[W] extra damage if you hit with a light blade or a spear" against a target granting combat advantage rides the charge attack's own hit (`chargeExtraDamageModifier`), and "charge a target and hit it" needs the hit (`onlyOnHit`); `distantAdvantage` (ranged and area attacks gain combat advantage against an enemy two allies flank); Notes for an invisible attacker a sense perceives and for a trigger rider held back by its own condition. REPLAY CONSEQUENCE: a schema-94 record's Insightful Riposte opens the roll window instead of a turn-long +3, a Veiled Missile hit rolls a Stealth check the record has no roll for, Ring of Giants no longer adds to ordinary hits, Surprising Charge damage lands only on the charge's hit — its commands no longer resolve the same. Schema 94 records are refused for resume and at submission, never rewritten. // 94 (0.8.342, 2026-10-16 — the owed list worked through, three lanes (attack flow, rule readings, Hexblade), see ENGINE-SEMANTICS.md "0.8.342"): nested attacks can wait for a seat's window (directed and granted swings, several swingers in turn via `swingerIds`, a charge an effect makes, `secondaryAttack` / `rechargeOther`, a response a seat answers with, a readied attack a Move sets off — `Ctx.nestedAwaiting`, `ParkedSegment.ifHit`, `FrameOpts.then`); `AttackOptions.mode` (the seat names a Melee-or-Ranged card's half, judged from the square the card's own move lands on; `ViewPower.attackModes`); an attack never targets its own user and a dominator's command is at-will only; a wall touching the boundary two neighbouring squares share gives cover (`wallOnSharedBoundary`); regeneration whose own duration outlasts the fight heals between fights (`regenerateBetweenFights`); `Delay.afterId` / `ActionBudget.delayAfterId` / `Delayed.afterId` and a resumed delay's initiative count rewritten (`settleDelayedInitiative`; counts may be fractional); `TriggerFilter.opportunity` (Unbalancing Attack's provoked opportunity attack); `onlySubject 'attackBeneficiary'` + `beneficiaryOf` and `extraDamage.subtract` (Cruel Cut Style); `TraitKey 'shiftThroughEnemies'` and the mid-shift offer window (`reaction.pending`, `resumeParkedWalk`) for Pitted Flowstone. REPLAY CONSEQUENCE: a schema-93 record meets windows it has no answer for (a nested swing's Sneak Attack offer, a readied attack mid-move, a mid-shift acid offer, a Melee-or-Ranged pick), a neighbour across a wall end is under cover (−2, no reveal), a delayed creature's initiative changes on resume, a dominator's non-at-will command is refused and regeneration heals between rooms — its commands no longer resolve the same. Schema 93 records are refused for resume and at submission, never rewritten. // 93 (0.8.341, 2026-10-13 — the owed list: square-by-square paths, Cruel Cut Style, Martial Vigor, Battle Inspiration's Tactical Presence; see ENGINE-SEMANTICS.md "0.8.341"): `ChooseForcedMoveDestination.path` / `ChooseMoveDestination.path` — a seat's own route, judged square by square (`forcedPathRefusal`, `movePathRefusal`) and walked as given (`ForcedMoveInput.path`, `EffectEnv.chosenPath`); `Predicate 'target.noAlliesAdjacent'` (Cruel Cut Style's Cleave: "no other enemies are adjacent to the target"); "any ally that hits the same target with an attack gained from an action point" is a standing `allyHits` grant with `apAttack` judged on the ALLY's point (Martial Vigor); a feature's "If you have the X class feature, the bonus equals your Y modifier" re-values the sentence before it when the sheet has X (Battle Inspiration at Int). REPLAY CONSEQUENCE: a schema-92 record's forced-move and move answers carry no route and resolve as before, but a Cruel Cut fighter's Cleave lays ongoing damage (a save the record has no roll for), a Martial Vigor warlord's allies open surge spends, and a Tactical Presence warlord's Battle Inspiration grants a different number — its commands no longer resolve the same. Schema 92 records are refused for resume and at submission, never rewritten. // 92 (0.8.340, 2026-10-13 — the Oct 13 catch-up: a user's 3QUO21P5 / YPUWSQke / eJAy, the owed Battle Inspiration; see ENGINE-SEMANTICS.md "0.8.340"): becoming hidden needs superior cover or total concealment against the watcher, or its blindness to you (`canBecomeHiddenFrom`; plain cover keeps you hidden, it no longer makes you so); the `Bluff` command (feint: Bluff vs passive Insight, `grantingAdvantage` until the end of the user's next turn, once per enemy per encounter, a minor with `bluffCaMinor`); reaction-window augment tiers (`TriggerThen.augments`, `WindowOption.augment`, `React/Interrupt.augment` — Adept's Insight's 1d4+1, Defensive Armor's +5, paid from `usage.pools.pp` when the seat answers); `TriggerWhen 'healedAlly'` fired by `heal()` for the healer. REPLAY CONSEQUENCE: a schema-91 record's Hide behind plain cover is refused, a window the record has no answer for opens on Inspiring Word and on an augmentable reaction, and a Bluff command did not exist. Schema 91 records are refused for resume and at submission, never rewritten. // 91 (0.8.339, 2026-10-11 — the Oct 11 catch-up: a user's u2vy6CKj / Mcsi0ZwR / o6dvY5ld, a user's YKkcVH3b; see ENGINE-SEMANTICS.md "0.8.339"): a creature pick rides the branch window that follows it (`PendingEffect.chosenId` on a `chooseEffect`; Sacred Flame's ally no longer asked forever); a wielding requirement for a weapon group is met by EITHER hand (`inEitherHand` — Sudden Bolt beside a main-hand dagger and an off-hand hand crossbow); "Reduce any pull, push, or slide … by N" is reported, never a slide (Surefooted Retort); a hit rider after a feature head the grammar did not read is noted, not a free-standing hit trigger (Sniper Action's shift); a zone's "<subject> regains N hit points" heals the subject named (`whoFrom`; Devouring Flies healed the enemy whose turn it was); `TriggerFilter.whileHidden` + the `remainHidden` effect + `CombatantHistory.remainHiddenAttack` (Unseen Shot: a miss while hidden with cover or concealment keeps the rogue hidden); `BasicStandIn.encounter` / `closeToo` / `spends` (Boots of the Mighty Charge: any at-will or encounter melee or close-burst weapon attack at the charge's end, spending the boots' daily; `spendingStandInFor`). REPLAY CONSEQUENCE: a schema-90 record's Sacred Flame answers resolve differently (one window fewer), a Sudden Bolt refused is accepted, a Surefooted Retort slide and a Sniper Action shift vanish, a Devouring Flies zone heals a different creature, an Unseen Shot miss opens a window and keeps a hidden state the record lost, and a charge chooser lists more cards — its commands no longer resolve the same. Schema 90 records are refused for resume and at submission, never rewritten. // 90 (0.8.336, 2026-10-05 — a user's mWMj14RNZCGmueRR87X3, see ENGINE-SEMANTICS.md "0.8.336"): a melee weapon power the main hand cannot make (a ranged weapon there, or a wield requirement only the off hand meets) is swung with the off-hand weapon (`weaponFor`; Low Slash and Unbalancing Attack beside a hand crossbow); a card that enters the form the creature already stands in changes nothing (no exit-and-re-entry — Sudden Bite in beast form). REPLAY CONSEQUENCE: a schema-89 record's Low Slash with a crossbow in the main hand was refused and is now accepted (its rolls join the rng stream), and a re-entered form no longer emits StanceEnded/StanceEntered; schema 89 records are refused for resume and at submission, never rewritten. // 89 (0.8.335, 2026-10-04 — a user's PoFhzjkWTvezwzo9HnYV, see ENGINE-SEMANTICS.md "0.8.335"): the `dominatedAction` window carries `runCells` and `ChooseDominatedAction.run` makes the dominated creature RUN (speed + 2, `running` until the start of its next turn) — a window's shape and a command's meaning; `TriggerDef.filter.whileNotInBeastForm` (Pouncing Form: the Wild Shape use that ENTERS beast form offers a shift of the Dexterity modifier); a third forced-distance sentence shape (Hamanu's Terrible Roar: "whenever you hit a target with a power that pushes the target, you can push the target 1 extra square"). REPLAY CONSEQUENCE: a schema-88 record of a dominated run does not exist (the command was refused), but a record carrying a Pouncing Form trigger or a Hamanu's modifier compiles to different pushes and an extra shift window; schema 88 records are refused for resume and at submission, never rewritten. // 88 (0.8.332, 2026-10-04 — the Oct 3 tracker batch, see ENGINE-SEMANTICS.md "0.8.332"): `Passives.forcedMoveProne` (Polearm Momentum: a push or slide of the printed count or more by a polearm or spear attack knocks the target prone where it lands, judged at the move's end on the attack's wield — the implement wield of an implement attack carries the weapon's groups when a weapon is the implement, `implementInfo` groups), the leave-first no-provoke sentence ("You do not provoke opportunity attacks when you make ranged or area attacks" — Shimmering Armor; `whenMakingNoProvoke` → `NoProvokeAttack`), `rangedConversions[].insteadOf` (Harrowing Swarm Stalker: the card's light-blade requirement is waived through the crossbow), the power-rules stamp as `{ key, bonuses }` objects (`stampedBuckets` reads the 0.8.327 pair too). REPLAY CONSEQUENCE: a schema-87 record's spear push of 2+ now knocks prone (a save and a stand-up the record has no answer for), a Shimmering Armor wearer's ranged attack provokes no opportunity attack (the OA's rolls vanish from the rng stream), and a Stalker's Unbalancing Attack through a crossbow is accepted where it was refused — its commands no longer resolve the same. Schema 87 records are refused for resume and at submission, never rewritten. // 87 (0.8.331, 2026-10-03 — a user's Oct 2–3 delve and builder reports and the 0.8.330 owed list, seven lanes and three review fix rounds, see ENGINE-SEMANTICS.md "0.8.331"): one sight predicate for opportunity attacks and "you can see" (`seesCreature`: per-observer hidden/invisible/concealment, a visible square of the target's space; obscurement concealment judged per square, `obscuredFrom`), `Move.autoRoute` (the delve drag walks an equally cheap route that provokes less and enters no new hazard), `NoProvokeAttack.fromTargets`, the `dominatedAction` window's `moveRoutes` + `ChooseDominatedAction.route`, Hide judged per enemy (one `hidden` condition per enemy, `data.vsId`; `status.hidden` = hidden from at least one); a hero's `$mba`/`$rba` is its basic card or a printed stand-in only (`basicSubstitute.when 'any'`), surge-option cards (`PowerDef.surgeCost` on `variantGroup` twins), the Off-Hand property enforced (`offHandAttackRefusal`, `offHandWeapon:*` feature flags, `AttackOptions.weapon` re-binding the ranged basic, view `powers[].weapon` / `weaponChoices`), `Predicate weaponName.hand`, `usePower.pick.hand` / `onHit` / `asRanged` / `withItem`, `StandingResist.whileHolding`; action-point triggers answer the USE the point bought (`filter.apSpentOn`, `filter.apAttack`, `history.apActionPending` / `apAttackId`; a charge counts), `history.firstTurnOfEncounter` (a delayed first turn has not acted), "you attack" heads are the owner's own attack (`usedPower` + `fromAttack`, `filter.implementType`; the own-item marker on implement cards), `Restriction 'grantCA'`, `TriggerRewrite.addValue`, `secondWind.bonus`, `DamageSpec.featureDice`, `allyHits.ca`, `ModifierApplies 'forcedDistance'`, Chauntea's offer on `spentHealingSurge.effectSourceId`; `StanceEntered/StanceEnded.form`, `Effect.aura.grow` + `auraSize` + `grantedAction.requires` / `once`, `shift.endUnoccupied`, `TriggerWhen 'creatureDrops'` (fired at every drop with `died` / `alreadyDown`; `allyDrops` / `enemyDrops` answer it relative to their owner and are no longer fired), `TriggerFilter.died` / `oneAmongOwners`, roll-table rows read and said per row, self-judged speed and initiative bonuses (`selfJudgedPredicate` — initiative can change), `times` on shift/move/teleport, `Effect.transferTempHp`, `Effect.redirectAttack` + `TriggerDef.redirectPick`, `skillCheck.opposedBy.each` / `exceeds`, `Duration 'untilExtendedRest'`, `regeneration.unlessDamageType` + `history.regenSuppressedIds`. REPLAY CONSEQUENCE: a schema-86 record's initiative order can change (a self-state bonus now counts), new windows open with no recorded answer (a drop trigger for a dying hero or a monster, Chauntea's Comfort, Two-Fisted Shooter's target pick, a dominated route, a surge-option card), action-point and "you attack" triggers fire at other moments, opportunity attacks vanish beside clouds and from a bow's target, Large targets lose concealment, Hide outcomes change per enemy, a hero's charge or granted basic made with its first at-will is refused, a longsword + hand crossbow seat has no ranged basic without the feat, a stance ending keeps a form's aura, speeds and forced distances, Fight On's uses and Encouraging Boost's heal differ — its commands no longer resolve the same. Schema 86 records are refused for resume and at submission, never rewritten. // 86 (0.8.330, 2026-10-02 — the real-play telemetry wave: fourteen lanes and the Sep 30–Oct 2 tracker tickets, see ENGINE-SEMANTICS.md "0.8.330"): psionic augment tiers rebase their damage onto the sheet number and a tier's Special can make the card an OA stand-in (`PowerAugment.basicSubstitute`, `TakeOA.augment`), the Battlemind aspects grant an augment option (`stance.grantAugments`, `AttackOptions.augmentFrom`); monster death responses are made at their printed cost (`PendingDeathResponse`, `DEATH_RESPONSE_COMMANDS`); "you take damage" interrupts answer at the hit stage before the damage lands (`fireTriggerPasses`, `AttackFrame.damageAskedFor`/`missPacket`, `resist type 'triggering'`); the failed-save window (`SuspendedCommand 'save'`, `rerollSave`, `autoSave`, death-save windows); riders the target carries (`TARGET_ATTACK_TAIL`, `startedTurnAdjacent`/`endNotAdjacent`, `Modifier.per 'sourceAllies'`, `target.oaAgainstMeThisTurn`, `VulnerableScope.opportunity`); corner-line sight and wall cover (`cornerLinesClear`), CA from an unseen attacker, scoped concealment (`hasAgainst`), Sneak Attack offered, charge routes (`Charge.acceptHazard`); exploration without an action economy (free StandUp, non-attack powers, toggle forms kept); `EffectWho 'eachAlly'`, `usePower.pick`, `shift.pathChoice`, `endOfTurn` adjacency, `spendUseOf`/`prepaid`, runepriest rune variants, `FORCE_AMOUNT` radii, zone receipts per turn, the geometry memo. REPLAY CONSEQUENCE: a schema-85 record meets windows it has no answer for (a failed save, a hit's damage interrupt, a death response's Shield, Sneak Attack's offer, Acid Surge's route, Hypnotism's menu), sees past corners it could not, is marked by one rune card instead of two, moves its allies and forced targets by different numbers, and spends triggered cards once — its commands no longer resolve the same. Schema 85 records are refused for resume and at submission, never rewritten. // 85 (0.8.327, 2026-09-29 — the 0.8.326 owed items, see ENGINE-SEMANTICS.md "0.8.327"): `PowerDef.variantGroup` — the cards sharing it on one combatant are one power offered several ways (the "(Poison)" card Power of Poison and the Widow of Arach-Tinilith allow, a daily's larger area): while any member is expended every member is refused, and the view reads them expended. REPLAY CONSEQUENCE: a schema-84 record that used both sizes of a daily in one day is refused at the second use. Schema 84 records are refused for resume and at submission, never rewritten. // 84 (0.8.325, 2026-09-29 — a user's vampire report, the Phase 3 open cases and Firewind Blade, see ENGINE-SEMANTICS.md "0.8.325"): a limited no-action trigger is offered (`offer`, lapse declines); `bloodIsLife` holds surges past the daily number and the short rest trims them and restores every hit point; `CombatantHistory.hitThisTurn`, `EffectWho 'oneEnemyHitThisTurn'` and `usePower '$atWill'` (Rain of Hammers Ki Focus); `TriggerFilter.oncePerAttack`; `freeHandsForGrab`, no grab release at a move's start, `EndEffect` on one's own grab, a dominated grabber lets go; `Passives.senseRanges` + `specialSenseSees` in combat advantage and concealment; enemies in the way give cover against a ranged attack. REPLAY CONSEQUENCE: a schema-83 record's Blood Drinker opens a window the record has no answer for, a second grab or a grabber's in-reach shift resolves differently, an invisible attacker loses combat advantage against a truesight monster, and a ranged shot past an enemy takes −2. Schema 83 records are refused for resume and at submission, never rewritten. // 83 (0.8.323, 2026-09-27 — the Sep 27 reports and the 0.8.322 owed items, see ENGINE-SEMANTICS.md "0.8.323"): a sheet-resolved [W] expression's head rolls under the wielded weapon's brutal rule (`DamageSpec.weaponHead`, set by compilePcPower when the card printed [W]; the head is a weapon part that adds no second enhancement); a teleport that moves ANOTHER creature opens the `moveDestination` window for the seat that owns the card when the mover's own seat is not asked (`openMoveWindow` forId; Victim of the Feywild's allies), the parked move carries the pick's `chosenId`/`pickedThisList` and the answer moves the window's own mover (`EffectEnv.resumeMoverId`). REPLAY CONSEQUENCE: a schema-82 record's brutal-weapon hero draws extra dice on every 1 (the rng stream moves from the first such swing), and a Feywild-shaped teleport opens a window the record has no answer for. Schema 82 records are refused for resume and at submission, never rewritten. // 82 (0.8.322, 2026-09-26 — the Sep 24–26 tracker wave, see ENGINE-SEMANTICS.md "0.8.322"): a grab ends when a door leaf closes between grabber and grabbed (`checkGrabs` reads line of effect; `CloseDoor` runs it); a close-burst card whose Special names the charge is a charge attack (Hydra Charge — `standsInForBasic`/`chargeSubstitutes` admit `closeBurst` with `basicSubstitute.when 'charge'`); feature-supplied quarry/curse dice stamp the built-in receipt (`designationDiceUsedRound`), so a two-attack power's second swing rolls no second set; an immediate interrupt on "an enemy hits or misses you" answers the hit stage (`when 'hit'`) and the miss (`TriggerDef.alsoWhen 'enemyMissesMe'`, paid on the miss's own phase) and an attacker's penalty the interrupt lands re-judges the same die (`AttackFrame.addedToRoll`); a requirement's "no weapon or shield in the other hand" is `handFree` (Bladesong had compiled to a shield requirement); "You pick an adjacent enemy and move up to your speed" is a `choose` around the user's own move with `move.noProvokeIf 'endsAdjacentToTarget'` (Pass Forward; the creature pick's pending carries `pausable` so the seat picks the square, and a chosen creature is never asked for its own square); "you can teleport one or two allies within N squares of the target each to different squares adjacent to the target" is a declinable ally pick with a nested second pick (`choose.except 'pickedThisList'`, `EffectEnv/PendingEffect.pickedThisList`). REPLAY CONSEQUENCE: a schema-81 record's grab across a closing door now ends, a charge naming a burst card is accepted, a second-swing quarry set is not rolled (the rng stream moves), an interrupt window opens where none did, Bladesong is legal where it was refused, Pass Forward opens a creature pick and a destination window instead of walking the enemy, and a Feywild hit opens ally picks. Schema 81 records are refused for resume and at submission, never rewritten. // 81 (0.8.321, 2026-09-26 — playable notes, the Phase 3 correctness passes and coverage/batches-0924, see ENGINE-SEMANTICS.md "0.8.321"): ApplyEffect labelled "by hand: …" logs a By hand Note and the host's seatMayIssue by-hand rule (self / a creature one of the seat's last four uses targeted / a helpful effect on its own side); Divine Challenge's engage counts an attack and measures a Large enemy's whole space, Divine Challenge and the Aegis powers release the previous target, Aegis of Ensnarement fires only on its trigger; "until you use this power again" waits for that power; immediate actions reset at the start of the owner's own turn (PHB p.268), a readied action lapses at the readier's next turn, needs "can act" and clears at fight end; moveMustEnd on prone mid-move; a power's own walk goes square by square (walkSteps: OAs from each square left, leave/shift triggers, zones, resumeEffectWalk), slowed mid-move stops after 2, a slowed run is 2 + 2 (RC Slowed: "it can take actions, such as the run action"); footprintDistance for Large push/pull/slide, entersHindering with the Catching Yourself save, pushes enter zones; targetUnseen denies combat advantage, area-burst cover from the origin; rollEndOfTurnSaves skips the dead, a bare seat RollSave is refused; wakeUp ends only the dying unconsciousness, a death-save 20 heals through heal(); MoveGrabbed asks OAs per step from the square left and Large drags keep their footprints; coverage batches — turn-boundary bodies (turnBoundarySentence), durationSpecial clocks, hit/ally/self-attack riders judged on the card's printed filters and never landed at use, retaliation heads (retaliationAsHead), "against <a creature>" modifiers (vsCreature / from / victimScopeAt). // 80 (0.8.319, 2026-09-25 — hotfix for the reports after 0.8.318, see ENGINE-SEMANTICS.md "0.8.319"): a grab's who is the creature grabbed ("you grab the target" grabbed the user); PowerDef.weaponBound — the Ranged Basic Attack is always seated and binds to the hand holding a ranged or thrown weapon at Start and on every SwapWeapon, refused with a reason when none is held; readied enemyEntersReach needs line of effect and a door opening sets it off; a printed drop interrupt is the wouldDrop hit window; "regain 1 hit point" and "can spend N healing surges" read. // 79 (0.8.318, 2026-09-24 — the Sep 23 tracker wave and the items 0.8.317 deferred, see ENGINE-SEMANTICS.md "0.8.318"): opportunity-action cards whose trigger is the provocation (Combat Agility) in the OA window, queued past the triggering action; seat-aimed forced moves pass through the moved creature's allies (forcedPassOk); an area wall's "the wall" Effect is a zone; hitOnlyOne, filter.minTargets, attackMade who self; Duration.eachFailedSave and secondaryOn eachFailedSave; stage origin primaryTarget; a free or no-action hit/allyHit trigger answers one pass of the hit (filter.phase); turn-boundary bodies are custom-marker aftereffects (sotnt); beastLine/beastKind, grantCA to companion and once, NotExpendedWhen secondaryMiss, readied and granted area placement via areaAnchor/pendingUse, forcedMove.dice; Zone.band, ground-level painted cover, keep-moving fliers fall, potion drawn with no free hand noted; target-carried "on its next turn" clocks are subjectTurn, parseTriggerText ownerName, whole-attack pass wholeFired re-measure, oncePerAnyTurn clears on a resumed turn; monster heads read their own creature (who self, enemyAttacksOther onlyIfNotIncludingMe with the mark, allyHit/allyAttacked rangeTo ally, afterAttack) and filter.powerIds; attack events carry the power's facts (powerFacts), filter.keywordAll, monster move heads keep the mark (withMoveTiming; walk interrupts not automated), filter.subjectCompanion; companion subjects with can/may/must, shift plus, target.isCompanion, declinable chooseTarget (choose.optional), triggeringCrit, sight-blocking and concealment bands with vertical line checks and aloft entry cost, eitherTarget/otherTarget pair links with standing clocks; compendium kits read "Range N", plain or readable target phrases, and a printed recharge condition as rechargeWhenBloodied; PcSetup.defensesIncludeLoadout (a builder seat's AC already carries a Defensive weapon); PcSetup/Combatant.unarmedDie (an empty hand's [W], 1d4 unless a feature says otherwise). // 78 (0.8.317, 2026-09-23 — the Sep 22 tracker wave; ROUND 2 same release, never deployed between: heights/columns and area vertical bands in areaCaught, null ceiling = open sky, forced moves fire `moved` with qualifier filters, eventActorId subjectTurn, oncePerAnyTurn, pre-roll interrupt and readied-mid-swing parking, between-swing re-measure, response-area pendingUse refunds, off-hand term and typed components on a miss, beast stages from the beast's own attack, dominated windows and self-command refusal, belt-potion draw in legality, Levitate sustain, chargeOnly/chargeNoProvoke, footprint walls and forcedStepOk — see ENGINE-SEMANTICS.md "0.8.317 round 2"): a dualWeapon "Melee or Ranged weapon" card held with a heavy/light thrown weapon resolves as a ranged weapon attack at weapon.ranged when every named target is beyond its melee reach including the card's own pre-attack move, otherwise melee; `moved` carries movedBy for another creature's effect-line teleport and TriggerFilter.willingOnly ("moves willingly", Go with the Flow) ignores such moves; the "number of squares you <verb> … equals your <ability> modifier" sentence takes an object per verb (Shout of Triumph + Virtue of Valor pushes and slides Con squares); Delay also ends beneficial end-of-turn conditions the delayer's side placed on its own side, keyed to the delayer's or a turn-sharing companion's turn (harmful-to-carrier and enemy-sourced wait; zones not swept). // 77 (0.8.315, 2026-09-21 — the owed items of the Sep 20 wave): Effect afterTriggeringAttack + CombatState.pendingAfterAttack (an immediate interrupt's "After the attack is resolved, …" clause runs after the triggering swing resolves; a printed "you can" is a seat offer taken on lapse); ActionBudget.chargePending (a charge suspends with its move and finishCharge swings from the arrival square; stopped short = no attack, standard spent); Delay runs the printed end-of-turn split for conditions ON the delayer (own/ally-sourced end now, enemy or harmful-kind wait) and a resumed turn arms its clocks; becomeTarget reads the attack's-eye phrasing (Watch Out!); feat-replaces-power pairs read from the feat text. // 76 (0.8.314, 2026-09-21 — the Sep 20 wave, six lanes): Delay lapses at the delayer's own initiative and is cleared at encounter end and rests, a delaying creature takes no action incl. potion/Second Wind; forced movement the seat owns is up to the printed distance (Decision.forcedMoveDestination.canDecline, ChooseForcedMoveDestination.decline); MoveDestination adjacentToAlly measures from the ACTOR's allies and opens the seat's chooser; an offered interrupt/reaction ATTACK is offered only when legal and a refused response refunds its use; Effect becomeTarget → TriggerDef.interruptEffect redirectToMe (the hit stage re-aims, re-rolls damage for the new target); RollKind damageBonus; TriggerDef.filter.rangeTo 'ally'; SwapWeapon: a two-handed main hand empties the off hand in the same event, the swap cost counts hands, the implement follows the hands, ViewCombatant.hands; Combat Superiority stops movement through the seat's OA window too (leftover squares lost); "X or Y" between two lone movements (with an optional can/may) is a seat choice, residue is reported; spendAction notes a minor paid with a standard; companions seated from an "Animal Companion" card. // 75 (0.8.312, 2026-09-19 — the owed items of the Sep 19 wave): forcedMove.destinationOnlyIfTargeted (Centered Flurry of Blows: "or 1 square in any direction if the target wasn't targeted by the triggering attack" — the destination binds only the triggering attack's own targets); choose.decider 'target' (Iron Resurgence: "can then spend one or two healing surges" is a branch the TARGET's seat answers, surgeCount per branch); PowerDef.ownTurnOnly (Nature's Wrath is a free-action feature card usable only on the warden's turn; the end-of-turn mark stays as the safety net).
// 74 (0.8.311, 2026-09-19 — the Sep 19 bug wave): NATURE'S WRATH MARKS AT THE END OF THE TURN; the feature grammar reads "when YOU immobilize or slow an enemy" as `conditionApplied` + `causedByMe` (Crippling Crush) and gates a head's named weapon groups on the wield (`weaponGroupsNamed`); `PowerDef.secondaryAfterEffect` (Predator's Flurry: the secondary swings after the Effect line's move, `AttackFrame.secondaryDone`); `TriggerDef.offer/offerDefault/offerRequires/offerDeclineLabel` — a no-action rider the seat is ASKED about (the five flurries; `Decision.reaction.timeoutUses/declineLabel`; a lapsed window uses it); a slide "to a square adjacent to you" on an already-adjacent creature lets the seat pick among the squares that stay adjacent; zone `anchor: 'target'` + `excludeCenter` (Flame Seed); zone difficult terrain judged PER MOVER (`Terrain.difficultZoneRules`, `zoneDifficultFor`: `exceptOwner`, `filters.difficult`) and the `unhinderingGrowth` feature flag (Circle of Shelter); `Predicate 'target.surgesAtLeast'` + the "; must be bloodied and have at least two healing surges" target clause (Iron Resurgence); `EffectWho 'eachTargetEnemy'` (Draconic Challenge's sanction on the breath's targets); the item power "As the cleric's healing word power" compiles as Healing Word; the log projection gives rider damage its own line and every swing its damage roll (`CombatLogTarget.roll`). 73 (0.8.309, 2026-09-19 — the deferred items of the bug wave, two engine lanes): THE SEAT PLACES A MID-LINE BLAST (`Decision 'areaAnchor'` / `Command 'ChooseAreaAnchor'`; `blastAnchorOptions` sorted best-first so the engine pick is options[0]); "YOU CAN SHIFT" IS A PERMISSION (a can/may move opens a window the seat may decline; imperative moves unchanged; 136 cards); GRANTED ACTIONS NOW (`grantedAction.now` offered to each granted creature's controller — Inspiring Charge, Spirit of the Ram + 9); MOVES IN PRINTED ORDER and `MoveDestination 'vacated'` (Luring Strike; `history.lastMovePath[0]`); `DamageSpec.weaponTerms` (a hand mark per [W] term; a second [W] is a die, not a flat +1); `Predicate 'self.targetCount'` off `EffectEnv.powerTargetIds` (Vault the Fallen); distance riders naming two moves; `AttackFilter.vsCreature` + `EffectWho 'oneEnemyInArea'` (Battle Chant); skill checks against `opposedBy.who` and "don't provoke" (Dirty Tricks); `dualWeaponArea` at Start; forced moves and teleports write `lastMovePath`; the trailing "the target also takes this damage" folds into the area packet. REPLAY CONSEQUENCE: a schema-72 record with any of these cards places blasts, opens decline windows, offers granted moves, orders moves and rolls off-hand terms differently, and the rng stream moves from there. Schema 72 records are refused for resume and at submission, never rewritten. // 72 (0.8.308, 2026-09-19 — bug wave: a user's barbarian + bow ranger, a user's bard, a user's rest): A SECOND AREA OPENED MID-LINE (`Effect.areaEffect` — "You then howl in a blast 3 that includes the target"; the engine anchors it on the placement catching the most enemies); OFF-HAND DAMAGE (`DamageSpec.hand`, "(off-hand weapon)" rolls the off-hand die on 25 cards); A MOVE REMEMBERS ITS PATH (`history.lastMovePath`; `eachEnemyAdjacentDuringMove` / `oneEnemyAdjacentDuringMove`); A TRIGGER ANSWERED AFTER ITS ATTACK FINISHED OPENS ITS PICKERS (triggers.ts `allowEffectChoices` when nothing is suspended — the selfKills family had run non-pausable); BUILD RIDERS REVISE A PRINTED DISTANCE ("the number of squares you shift equals your Dexterity modifier" → `{squares, ability}`; 25/28 cards); A MOVE THAT LED A CLAUSE IS TAKEN FIRST and the mark reader no longer swallows it (13 cards recompile); A CONJOINED FORCED MOVE KEEPS THE CLAUSE'S SUBJECT (Thundering Howl, Demoralizing Shot); `OATaken` CARRIES THE ATTACK'S OWN ID (`UsePowerOpts.attackId`, ids unchanged); A WITHHELD DEFENCE IS -1 NOT 0 (`DEFENSE_WITHHELD`); the leader heals compile from their own text (compiler-only). REPLAY CONSEQUENCE: a schema-71 record with any of these cards lands blasts, off-hand riders, distances and kill-triggered windows differently and the rng stream moves from there. Schema 71 records are refused for resume and at submission, never rewritten. // 71 (0.8.307, 2026-09-18 — a user's drow druid, trackers vjjYna1iRzTFUdAGm0Y4 + 1K4AM2oxMO67L0ylrLUN + ez8HonKTFrfN8cQyDrWi): AN ATTACK THAT DOES NOT INCLUDE ME IS ITS OWN EVENT (`TriggerWhen 'enemyAttacksOther'`): "an enemy adjacent to the hyena makes an attack that doesn't include it as a target" (War Hyena's Savage Response; 187 compendium rows print the clause, 137 more the "include you" spelling) had fallen through to the generic `attacked` reading, whose `matches()` requires the owner to BE a target — so the reaction fired only in the one case the card forbids, and between a blast's targets. The new event is fired once per use from the tail of `resolveAttack` after every target resolves (RC p.195: an immediate reaction waits for its trigger to finish), with the attacker as subject and its whole target list; `excludesSelfFromTargets()`/`adjacentToSelf()` in triggerText.ts read the printed exclusion and adjacency, a monster naming itself where a character says "you". ADMINISTER A POTION (`DrinkPotion.targetId`): a standard action for an adjacent ally or helpless creature (RC Manipulating Objects), a minor for a self-drink, free while exploring; the drinker's surge and hit points; refusals name the creature. A DOMINATED CREATURE REACHES FOR ITS BASICS (brain.ts, not replay-affecting: records carry the brain's commands): `$mba`/`$rba` join the at-will list, a charge at the nearest of its own allies before the stagger fallback. "MOVE N SQUARES VERTICALLY" IS REPORTED, NOT WALKED (Levitate had compiled to four free floor squares). REPLAY CONSEQUENCE: a schema-70 record whose monster carries a does-not-include-me trigger now fires it on different attacks and not on the ones it did, and the rng stream moves from there; a Levitate use no longer offers a walk. Schema 70 records are refused for resume and at submission, never rewritten. // 70 (0.8.306, 2026-09-18 — a user's monk, trackers Oc4JTw6rASaiO4p2uNQq + AXv3Cy3KeI5bXs9T1HrU; the 0.8.305 residuals): A LONE PRINTED STAGE IS THE USER'S UNLESS THE HAND-OFF SENTENCE SAYS OTHERWISE (`promoteLoneStage`): "At the end of the move, make the following attack" (Salamander Charge) and 18 other cards whose only attack sits under the second block now compile as attack cards with their real bonus; a third-person "makes … attack" hand-off is the conjuration's/zone's, "is subject to" the zone's, a stage priced as its own action or printing an area the range line cannot carry is reported. A MOVE THAT LEAVES A TRAIL (`MoveTrail` on move/shift; "The squares you leave become a zone …" / "each square you leave is filled with fire"): the reachability search records how each cell was reached, `trailCells()` rebuilds the chain after landing, `placeZone()` covers every square left and never the one ended in; a teleport lays nothing (Salamander Charge, Fire Walk, Steps of Grasping Fire). A RETALIATION SENTENCE ("any enemy that hits you takes N damage") no longer compiles as damage to its own user — reported whole (17 cards: Steps of Grasping Fire, Flameheart Rage, Vezzuvu's Armor, Part the Seas …); not automated yet. A CONDITIONAL RIDER THE SHEET CAN SETTLE IS STAMPED (`RiderCharacter.manifestations`, `conditionHoldsNow`): "when manifesting firesoul or stormsoul" on a genasi with exactly one manifestation (Shocking Flame +2/+4 melee, untyped for now); two manifestations stay a reminder. "ENTIRELY WITHIN" A ZONE (`ZoneEffects.occupancy: 'entire'`, `insideZone()` at every zone site): a Large creature with one square in Cloud of Darkness is not blinded. `self.powerActive` ("The power X must be active" — 242 rows) judged against the stance that carries `sourcePower`, failing open where the named power lays a zone or conjuration. REPLAY CONSEQUENCE: a schema-69 record's Salamander-shaped card now rolls dice and lays a trail zone, a promoted card's target list changes, a Large creature at a zone's edge is unaffected, a Form-of attack outside its form is refused. Schema 69 records are refused for resume and at submission, never rewritten. // 69 (0.8.305, 2026-09-18 — a user's druid, trackers WllWOhELRMlguqjGtKps + nB5bLpMSgaiqnEA2u7DE; a user's druid, O1X8hR67zWWkVH9Irx4f): six engine shapes across two lanes. A CHARGE OFFERS EVERY PRINTED STAND-IN (`chargeSubstitutes`, movement.ts; `Legality.preview.chargeOptions`): the charge site resolved only `$mba`, and in beast form the synthesized melee basic attack is refused by the form gate — silently, inside `executeCharge`, after the standard action was spent — so a wild-shaped druid charged three times and swung nothing while Grasping Claws ("can be used as a melee basic attack") sat unused. The printed melee basic attack still comes first whenever it is legal (the brain, an old record and a command naming no power keep their swing); a stand-in is the default only when the basic attack itself is refused, and a charge that could end in no attack at all is refused before it costs the action. A TRAILING SCOPE AFTER A LIST OF BONUSES GOVERNS THE WHOLE LIST (`parseStandingModifier`): "+1 bonus to attack rolls and a +2 bonus to damage rolls with charge attacks" (Enraged Boar Form) had the charge condition on the damage half alone; shared only when no earlier segment carried a scope of its own. A BEAST FORM CARD'S FORM IS A BEAST FORM (`stance.beastForm` from the printed Beast Form keyword; `inBeastForm` read at the power gate, the defense profile and the `self.stance` predicate): a "Form of …" daily superseded Wild Shape's `beast` stance and the druid counted as in no beast form. AN OPPORTUNITY ATTACK NEEDS EYES ON THE SQUARE LEFT (`opportunityAttackReason`; RC p.246 "you must be able to see the enemy"): blinded takers already stood down, and now a taker with no line of sight to the square the mover left (a reach-2 threat through a sight-blocking zone, a wall corner) stands down too, at both the movement and the ranged/area provoke sites; `hasLineOfSight`/`lineClear`/`combatantsSee` take the observer so a zone that exempts its maker (`ZoneEffects.exceptOwner`) never blocks its maker's own line, and the brain's risk estimate agrees. CLOUD OF DARKNESS PLACES ITS CLOUD: the zone lift reads "the burst creates a <thing> that remains …" (not only the word "zone"; conjuration/summoning cards excluded), `whileInside` reads "within it"/"until they exit", "totally obscured" → `ZoneEffects.totalConcealment`, "except you"/"immune to these effects" → `exceptOwner`; and a card with no attack and NO printed Target line whose whole body places a zone/conjuration/summon compiles `targets.count: 0` (215 prod cards: zones, walls, conjurations, summons) so its `PowerUsed.targetIds` are empty and the seat is not asked for targets. STAFF EXPERTISE STOPS THE PROVOKE (`Passives.noProvokeAttacks`, `NoProvokeAttack {kinds, predicate}` from compileFeature's "when you make a ranged or an area attack with a <thing> as an implement, you don't provoke" reading; `rangedProvokeSuppressed` at both provoke sites, judged against what is in hand now). REPLAY CONSEQUENCE: a schema-68 record's beast-form charge now draws attack dice it did not (rng mismatch from the first such charge), a blinded or sightless taker's recorded opportunity attack no longer happens, a Staff Expertise seat's ranged implement attack no longer provokes, Cloud of Darkness and every card of its wording now place a zone that blinds and blocks sight, and place-only cards gather no targets. Schema 68 records are refused for resume and at submission, never rewritten. // 68 (0.8.301, 2026-09-16 — a user's monk, sixth pass: the whole flurry card): three engine shapes. "DURING YOUR TURN" IS A FILTER (`TriggerFilter.ownTurn`, judged in `filterPasses` against the turn holder and the creatures sharing its turn): the trigger grammar had read past the phrase on 24 printed cards (the five Flurry of Blows, Dual Weapon Attack, Spiral Dance Assault, the bladesinger bladespells, Dimensional Cleave…), so a flurry fired off an opportunity attack on an enemy's turn. THE FLURRY'S TARGET LINE AS PACKETS (`combat/flurry.ts`, used by BOTH producers — the source card `compilePcPower` compiles for a delve seat and the `featureOverrides` entry): "One creature" at Melee 1 is ANY adjacent enemy — one nested `choose` per creature the line allows (`prefer: 'target'` on the first so the engine pick and the chooser default are the attack's own target while it stands; `except: 'hitThisList'` on the next so "one or two" is two DIFFERENT creatures; "each enemy adjacent" flat), and a target the attack killed drops out so the flurry finishes the neighbour. THE COMPILED CARD CARRIES THE SCALING: 0.8.297's Target-line scaling and Stone Fist's not-targeted bonus had reached the override alone, which an owned card never uses — the seat's flurry hit only the attacked creature, at every level, with no bonus. Desert Wind / Iron Soul / Eternal Tide now compile as flurries too (afterAttack, once per round, own turn). REPLAY CONSEQUENCE: a schema-67 record's flurry now opens chooseTarget windows the record has no answers for, damages creatures it did not, and stays silent off an opportunity attack it once answered; the rng stream moves from the first flurry on. Schema 67 records are refused for resume and at submission, never rewritten. // 67 (0.8.300, 2026-09-16 — a user's monk, fifth report on the flurry, trackers Mk0ksxY5qqHngSkoGa4K + eHlbp5JNu3YKvkaj86qX): A ROOM'S ROUND 1 CLEARS THE ROUND-SCOPED RECEIPTS. `beginCombat` emits the new encounter's RoundStarted itself and reset only `powersUsedThisRound`, `actionPointSpentRound` and `turnStartedRound`; `triggersFiredThisRound`, `designationDiceUsedRound` and `sneakUsedRound` were cleared only by `onRoundStart` (round 2 onward). A once-per-round trigger that fired in the last round of the previous room — Stone Fist Flurry of Blows — was refused for the whole first round of the next room; his three runs show the flurry firing in room 1 round 1 and never in room 2 or room 3 round 1, then again from round 2. Now all three clear with the other two. REPLAY CONSEQUENCE: a schema-66 record whose first room-2+ round hit with such a trigger owned now fires it — a flurry packet damages a creature it did not, and a creature-pick window opens where the record has no answer. Schema 66 records are refused for resume and at submission, never rewritten. // 66 (0.8.298, 2026-09-15 — a user's monk, fourth report on the flurry): ONE CREATURE-PICK WINDOW AT A TIME. A creature-pick window does not suspend the effect list (the team-seats contract), so a list with two picks — the flurry's adjacent enemy, then Starblade's thrown target — opened both windows in one pass and the seat saw one; the other hung until its timeout. `askForChoice` now QUEUES a second pick for the same seat and attack behind the open window (`pending.rest`), and it opens when that one is answered; `hitThisList` rides the pending record so the later pick still prefers a fresh creature. REPLAY CONSEQUENCE: a schema-65 record with two simultaneous chooseTarget windows carries a ChooseTarget for a decision id that no longer exists at that point; refused. Schema 65 records are refused for resume and at submission, never rewritten. // 65 (0.8.297, 2026-09-15 — a user's monk, third pass, tracker zlVSYJBqxS533QqiXXga): a ONE-creature subject that excludes the target ("one enemy within 5 squares other than the target" — Starblade Flurry's thrown packet, Lightning Strike's second bolt) excludes it BEFORE the engine picks (`subjectsOf`, effects.ts), and a seat's chooser never lists the excluded creature. Before, the best candidate was taken first and then dropped for being the target, so the packet vanished whenever the nearest enemy was the one just hit. Also the flurry's printed target scaling (`flurryPackets`, featureOverrides.ts) and `DamageSpec.notAttackTargetBonus` judged against `EffectEnv.attackTargetIds` (the triggering attack's target list, carried onto parked effects) — compiled shapes, re-stamped at Start. REPLAY CONSEQUENCE: a schema-64 record whose Starblade (or Lightning Strike) packet vanished now damages a creature it did not, and draws no extra rng for it but changes hit points from that point on. Schema 64 records are refused for resume and at submission, never rewritten. // 64 (0.8.295, 2026-09-15 — a user's hybrid ranger again, tracker 2cml3gxi7zZI3mw4ye9P): two engine shapes. A CARD IN PLACE OF THE OPPORTUNITY ATTACK: the opportunity-attack window carries `options` — the seat's cards whose printed text lets them stand in for a melee basic attack (`PowerDef.basicSubstitute`, `when` 'any' or 'opportunity': Fading Strike under Hunter Fighting Style, Grappling Strike, Probing Attack, Eldritch Strike, Hold Fast, Virtuous Strike) that are melee, unspent and legal against the mover now — and `TakeOA.powerId` swings the chosen one through the same free, no-provoke use the basic attack took (an encounter card spends its use). The brain, an auto-reacting seat and the timeout keep the basic attack, so no old record's OA changes. A card stood in for the charge attack before (`chargeable`) and still does; a stand-in for the opportunity attack ALONE no longer charges. THROWN IS NOT RANGED: `SwapWeapon` and the seat's Start-time compile re-aim a `dualWeapon` card ("Melee or Ranged weapon") to the ranged half only for a ranged WEAPON (`isRangedWeapon`: a bow, a crossbow, a sling); a dagger, a javelin or a handaxe — a melee weapon with a thrown range — keeps the card melee. Before, any printed range made it ranged, so the reporter's Fading Strike shot point-blank and provoked with a melee weapon in hand. Also carried (no record shape of its own): `oaProvokedBy` rides the opportunity attack's use, so a defender's "+4 AC against opportunity attacks you provoke by making a ranged attack" (Hunter Fighting Style, `AttackFilter.provokedBy`) counts only there. SAME RELEASE, the rest of the ticket: FEAT STAND-INS (`Passives.basicStandIns`, `standsInForBasic`) — Heavy Blade Opportunity's at-will weapon attack with a heavy blade in hand and a Greater Style feat's associated powers join the opportunity-attack window and the charge legality; A GRANTED BASIC ATTACK (`usePower '$mba'` by an ally) opens a `chooseEffect` window for the swinger's seat listing its any-occasion stand-ins (the basic attack first, so every automatic path is unchanged) when the effect list can park; SWAPWEAPON COST (`swapWeaponCost`) — a minor when a weapon is stowed or drawn, free under `freeSheathe` / `quickDraw` respectively, paid from the move or the standard when the minor is spent (it had gone negative and free), refused with nothing left; A DELVE SEAT CHOOSES ITS FORCED-MOVE SQUARE (`forcedMoveDestination` gate is now table OR `!autoPlayerReactions`, the schema-63 gate); AN OPTIONAL MOVE (`optional` on a `move` effect, "you can fly up to your speed") is never walked by the engine for a seat when the use cannot ask (a readied action) — the mover stays put. REPLAY CONSEQUENCE of these: a schema-63 record's seat-made slide now opens a window it did not, a granted basic attack opens a window it did not, and a SwapWeapon that had gone free may now be refused. REPLAY CONSEQUENCE: a schema-63 record cannot carry `TakeOA.powerId`, so no old OA replays differently; a dual card compiled under 63 with a thrown weapon was ranged and is melee when re-stamped at Start, so a resumed run would target and provoke differently. Schema 63 records are refused for resume and at submission, never rewritten. // 63 (0.8.294, 2026-09-15 — a user's monk, tracker bEtI7TbMCAzHATCBBwjv reopened): a delve SEAT gets the single-subject chooser. `askForChoice` (effects.ts) opened a chooseTarget decision for "one enemy adjacent to you" / "one ally within N" / "one enemy of your choice within N" riders only in table mode; in a delve the engine picked, and Starblade Flurry's added target landed where the seat did not aim. The gate is now `!options.autoPlayerReactions && isPlayerControlled(actor)` — a seat decides (its own deadline and 'engine' default keep the pace), a brain-run hero still lets the engine pick. REPLAY CONSEQUENCE: a schema-62 record in which such a rider resolved carries no ResolveDecision for it and replays differently. Schema 62 records are refused for resume and at submission, never rewritten. // 62 (0.8.291, 2026-09-14 — a user's hybrid ranger, tracker 0uaTAKwCwG3svttYmpZk): two engine shapes. A MOVE ACTION IS ONE ACTION: the squares left on a move (`actions.moveInProgress`) could be walked after a standard or minor action — the 5e split move, which 4e does not have; paying for any other action now ends the move in progress. REPLAY CONSEQUENCE: a record in which a seat resumed a move after attacking is refused at that step. SWAPWEAPON: the seat changes what its hero wields mid-delve (a minor action in combat on its own turn, free while exploring); cards flagged `dualWeapon` ("Melee or Ranged weapon") are re-aimed to the weapon in hand — a bow makes them ranged at the bow's distances, anything else melee at the weapon's reach. Before, the drawer's hand switcher saved the sheet and the engine kept the Start-time copy, so Fading Strike stayed a ranged attack (and provoked when adjacent) after the bow was put away. REPLAY CONSEQUENCE: a schema-61 record cannot contain the command, and cards compiled under 61 carry no flag, so nothing in flight crosses this. Schema 61 records are refused for resume and at submission, never rewritten. // 61 (0.8.287, 2026-09-13 — a user's barbarian, tracker DamlZHYC97C52B2DIdiT): three engine shapes. MOVING THROUGH ENEMIES' SPACES: a `passThroughEnemies` condition (Thunder Hooves Rage grants it for the rage with a budget of 2) lets `checkStep` cross an enemy's square mid-path — never end in one — and the move planner counts the DISTINCT enemies crossed this turn (`history.passedThroughThisTurn`, reset at turn start) against the budget, refusing the step that would exceed it; each crossing fires the new `movedThroughEnemy` event with the enemy as `other`, and the rage's grammar grants from it a one-turn `hit` trigger bound to that enemy (`onlyOther: 'target'`, once per turn) carrying the printed 1[W]. REPLAY CONSEQUENCE: a schema-60 record could not contain such a path (it was refused), so no old record replays differently; the compiled Thunder Hooves card changes shape (setups are re-stamped at Start). A TRIGGERED CLOSE BLAST OR BURST THAT IS NOT AN ATTACK answers with the power itself (`then.power`, as a triggered attack already did): War Cry's "your attack reduces an enemy to 0 hit points → close blast 3, push each enemy 1" now resolves the blast (free use, best anchor) instead of applying its push to the creature that died. REPLAY CONSEQUENCE: a record in which such a trigger fired now moves creatures it did not move and draws the rng for the blast's placement. A BONUS TO THE OWNER'S OWN MISSED ROLL (`then.addToRoll`, Heroic Effort's +4): offered in the stage-one `attackRoll` window beside the rerolls, the accepted bonus is added to the SAME die and the roll re-judged (RollMade with the bonus named; no new die). REPLAY CONSEQUENCE: a record whose seat answered such a window did not exist under 60 (the trigger was dropped at compile), so nothing in flight crosses this. Schema 60 records are refused for resume and at submission, never rewritten. // 60 (pass69, 2026-09-11): rules-fidelity wave — leaving any square adjacent to an enemy by non-shift movement provokes (destination no longer filtered); a close blast/burst forced move measures from the caster's nearest footprint square; a printed "either X or Y" is one `choose` branch offered to the owner seat (`chooseEffect`), default first branch; SpendActionPoint refused after a charge (RC p.240); a reach charge ends where the attack reaches; Grab needs a free hand; a daze landing mid-turn shrinks the rest of the turn (per-turn actionsTaken counter); Delay legal with a partial budget; range-line level steps ("burst 5 (10 at 11th level)"); DrinkPotion via heal(); minion temp hp absorbs; Second Wind refreshes with encounter powers; FirstAid command (stabilize/secondWind/grantSave); initiative ties by Dex score then a seeded roll-off; houseRules.diagonals15 honoured; damage riders and Rogue Weapon Talent paid once; group-choice Expertise reaches the roll; Combat Challenge trigger carries the mark condition and its basic-attack payload; Astral Seal is a standing next-ally-hit trigger; COMPANION DROP MODES by printed family (the Sentinel's animal disappears at 0 hit points and is neither killed nor dying, the Ranger's beast falls unconscious and dies only below negative bloodied) with the `RecallCompanion` command bringing a dismissed animal back for a minor action and a healing surge, and a short or extended rest doing the same for a surge at full hit points, while an animal still ON the board regains all its hit points at the end of a short rest for no surge; the owner's Second Wind healing a Sentinel animal for the owner's healing surge value; zone and aura start- and end-of-turn ticks reaching the companions that share the owner's turn; THE SHORT REST'S SURGE SPEND AS A DECISION FOR THE PARTY (RC p.263 / PHB p.263, "a character can spend as many healing surges as he or she likes"): `ShortRest` opens one `restSurges` window per player-controlled seat and parks the rest on a new `rest` suspension until every one is answered by `ChooseRestSurges` or defaulted, then spends what the seats chose, spends the standing 80% policy for the brain-run heroes and runs the single `shortRest` — so a recorded run now carries the seats' own answers where a 59 record carried the host's policy, and the rest's automatic companion recall has a per-seat opt-out (an animal still on the board still heals free). With `autoPlayerReactions`, or before the delve starts or after it ends, `ShortRest` is the command it always was. The rest's DEFAULT is a budget the sheet can pay in full: the recall costs one healing surge and is spent FIRST, so `defaultSurges` is capped at what remains after reserving it and `defaultRecall` is false when there is none to reserve — before, the hit-point spend ran first and an 80% floor could silently cancel the recall the window had advertised. A room whose enemy garrison dies OUTSIDE combat is now credited too (`creditClearedRoomsOutOfCombat`, exploration only): `RoomCleared` with the room's own xp and `DoorWardLifted` for the wards that finishes, and nothing else — no `EncounterCleared`, no end-of-encounter cleanup, no phase change. A host `SetHp`, a hazard tick or an attack on an object had left `roomsCleared` short, the finale's ward standing and the delve soft-locked... A companion whose printed row carries a HEALING SURGE SHARE ("Your animal companion shares your healing surge total. Whenever an effect requires your animal companion to spend a healing surge, the surge is deducted from your total" — HotFK Animal Companion) now spends, and heals by, its OWNER's surge and surge value: before, a surge healing on the creature either refused (the sheet gives it no surges of its own) or healed a quarter of the CREATURE's hit points, and the owner's second wind healed the OWNER twice when the class feature's own printed sentence was compiled onto the sheet (its subject, "your animal companion ALSO regains …", read as `self`). REPLAY CONSEQUENCE: a record whose encounter healed a Sentinel animal with a surge, or in which such an owner used Second Wind, restores different hit-point and surge totals than it did under the old reading. Schema 59 records are already refused, so nothing in flight crosses this. A companion that shares its owner's movement now TRAVELS WITH ITS OWNER out of combat: the delve's `Explore` (and a `Move` made while exploring) places every such creature in the owner's wake — the square the owner just left, then the squares behind that, then the ring around the owner — and a `RecallCompanion` re-reads who stands inside what, so a recalled animal's own aura is live the moment it arrives. Before, the owner explored alone and the encounter opened with the animal and the beast still standing at the dungeon entrance, and a recalled animal's printed aura stayed dark until something else moved. REPLAY CONSEQUENCE: every companion POSITION in an exploring record differs, and with it anything measured from a square. pass69 residuals: a standing hazard anchored on a creature is a zone that follows it; a secondary burst "centered on the primary target" is placed at that creature's square; "an ally adjacent to you" is exactly one ally at the anchor (a chooseTarget window when more than one qualifies); a printed either/or SUSPENDS the riders printed after it until the seat answers, the timeout default included, and a branch that opens a window of its own holds them until THAT window is answered (a creature-pick choose still does not suspend); "an ally adjacent to you OR THE TARGET" is one ally at either anchor, and "each ally adjacent to you or the target" is every ally at either. A monster hit that prints separately typed quantities compiles to those quantities and runs them through ONE intake, one event and one trigger pass (pass69, pass44's deferred runtime): "1d8+6 plus 3 force damage" and the corpus's majority spelling "1d8+6 damage plus 1d6 lightning damage" are an untyped base and a typed rider, not one hit typed entirely force/lightning, so a resistance reaches only the quantity its type covers and a resist-all applies once to the pool it covers (RC223/224/402; the mixed resist-all reading is an adjudication from RC224's non-stacking sentence, recorded in rules-compiler/pass69-pass44-runtime.md). REPLAY CONSEQUENCE, and the reason this rides schema 60 rather than a bump of its own: a row of this shape previously compiled to the rider alone and rolled NO base damage at all, so it now draws dice it did not draw before and the rng stream of any encounter containing one of those monsters moves. Every pre-deploy record is schema 59 and already refused, so no in-flight SuspendedCommand can cross the deploy and nothing in flight is re-read under the new reading. OBJECT TARGETS: every encounter object that declares hit points and is not a trap's attacker is SEATED as a combatant of kind 'object' (`objectTarget`) — a Ward-stone is a legal target for an attack whose target line admits objects (`targets.includesObjects`, or `filter: 'object'`) and for a basic attack (RC "Attacking Objects"), takes damage through the normal intake with an object's immunities (necrotic/poison/psychic; no Will), and is destroyed at 0 hit points, which ends a ward's buff and retires a broken turret. It never takes a turn, never provokes, never flanks, never occupies a square, is never healed, never gains a condition, is never MARKED (`applyMark` is its own path from `addCondition` and Combat Challenge is `auto` on every Fighter), is never designated as a quarry/curse/oath/shroud, is never force-moved unless the effect's own target line names objects, and is never counted for victory. `state.objects[id].hp` becomes a PROJECTION of that row (`syncObjectRecord`), so a host `SetHp` on a turret sticks and the map mirror's copy-back stops reverting damage. Trap attackers are unchanged. pass69 report wYR8UhPOKysFkfPyoTG5: a vulnerability that names no damage type is read — a bare "vulnerable N" is vulnerability to ALL damage, and one scoped to a class of attack ("to weapon attacks", "to attacks with the weapon keyword") or to the attacks of the creature that applied it ("to your attacks") applies only out of an attack that answers the scope, which the damage packet now carries (`DamageInput.attackClass`); "ONE enemy adjacent to your spirit companion" is one enemy, not all of them. Schema 59 records are refused for resume and at submission, never rewritten. 17 (Update 1, SC2): the `missedAll` trigger event — an attack power that rolled against its targets and hit none of them fires it once, after the last target resolves (Battlerager Vigor's temp hp on an invigorating miss; Resourceful Presence's temp hp); the `targetsIncludeAlly` trigger filter — Divine Challenge's punishment needs an ally of the paladin among the attack's targets, as the PHB says, so an attack at nobody of the paladin's side is not punished; the `self.wielding heavyBlade` predicate leaf (Heavy Blade Expertise's +2 to all defenses against opportunity attacks); the Presence family as decided shapes (Tactical Presence's half-Int as a POWER bonus on the ally's next attack roll this turn, so two warlords' presences do not stack — the RAW "only one of them"). 16 (Update 1, SC1): Hunter's Quarry's dice ride the first hit against the quarry since the START OF THE OWNER'S TURN (the `quarry` key of `designationDiceUsedRound` clears at the owner's turn start, not the round's; the override's trigger budget is `oncePerTurn`, the owner-window) — an opportunity attack in the next round before the ranger's turn had carried a second set of dice; Combat Challenge's mark lands on the FIRST target of a multi-target attack (`filter.primaryTargetOnly`; PHB: one target of the fighter's choice); the dwarf's Stand Your Ground as two traits (`forcedMoveMinus1`: an enemy's pull, push or slide moves the dwarf one square less; `saveVsProne`: a saving throw before an attack's prone lands); the elf's Wild Step as `ignoreDifficultTerrainWhenShifting`; the `self.hasTempHp` predicate leaf (Battlerager Vigor's +1/+2 damage while holding temporary hit points). 15 (Update 1, SB2): an attacker's on-hit window (`attackHit`, attacker side) is closed unanswered when a rider has already killed the target (a Lifestealer's necrotic on a minion — Grasping Weapon had been offered on a corpse); a free use that must pick its own target (`autoTarget`, "make the attack one more time") never picks the user's own side for an attack power; an off-hand weapon of the Unarmed group (a spiked gauntlet) leaves the hand FREE for `self.wielding handFree` (the builder's Brawler reading since 0.8.256).
// 14 (Update 1, S10): the delve's own rules — a WARDED door (DoorDef.warded) refuses OpenDoor / PickLock / ForceDoor until every listed room is cleared and the engine lifts the ward at the clear (DoorWardLifted); an attacker nobody on the targets' side had seen is Seen by that side as the attack is declared, and the declaration carries the distance (AttackDeclared.fromTheDark).
// 13 (Update 1, SB1): a creature that died or left play keeps its place in the order for the effects measured against its turns — when its slot comes round the clocks keyed to it arm and expire as if the turn had passed ("weakened until the end of the cultist's next turn" ends the round after the cultist dies; before, it lasted to the end of the encounter); "one creature grabbed by it" on a monster's line is the grabbed creature (`grabbed` subject) and the power requires a grab (`self.grabbing`) — before, the Brohg Hurler's Hurl Away threw the attack's target 10 squares and dealt its 2d10+5 on every use, hit or miss. 12 (Update 1, S13a): the class matrix's findings — an escape from a grab ("you escape the grab", Acrobatic Strike) is the end of the grabbed condition and releases the grabber's hold (the grabber no longer counts the creature as grabbed); before, the sentence had compiled as a grab on the reader. 11 (Update 1, S8b): the long tail — spending a healing surge is an event features fire on (`spentHealingSurge`, from `heal` after the surge is deducted, beside `usedSecondWind` when second wind spent it): "When you spend a healing surge, each ally adjacent to you regains hit points…" (Shepherd's Guard) heals the allies now (before, the sentence was a note). 10 (Update 1, S7): companions, summons and conjurations — a summon compiled from its card acts on its summoner's turn with the summoner's actions and the summoning rules' hit points and defenses, its command attacks are cards of its own, its Intrinsic Nature runs at the summoner's turn end when it was not commanded and its drop costs a surge; the shaman's spirit companion is a conjuration that spirit-origin powers are made from, that moves beside the owner's move action, that an attack at the threshold ends, that carries the Spirit Boon as an aura; a conjuration can be moved and dismissed and can block enemies; an owned creature's turn-relative clocks arm and expire with its owner's turn; "adjacent to your spirit companion" subjects, predicates and destinations; the spirit companion outlasts a room boundary (no ConjurationEnded "encounter ended" for it) and an owned creature's card is usable on its owner's turn. 9 (Update 1, S6): stances, auras, zones, conditions and durations — a card's riders under "until the stance ends" ride the stance and end with it (a stance per shape, ended by another, by unconsciousness, by the EndEffect command), scoped triggers granted for a clock, auras granted by an effect, what a creature has while inside a zone or an aura, zones that follow a creature, regeneration riders, enforced restrictions ("cannot stand up", "cannot take move actions", "cannot be marked"), labelled effects, marks on many, clocks that end on an event ("until you attack", "until you use this power again") or hold on a state ("until no longer bloodied"), save modifiers against an effect. 8 (Update 1, S5): movement and targeting — a move timed BEFORE the attack now happens before it (and the target may start that much farther away), a shift or teleport can be half the speed or an ability's modifier or reach a destination with no printed range, a seat's own move opens a `moveDestination` window (a decision in the record), a conditional third swing (Rain of Blows), moves between the swings of one use, a secondary that must aim at someone else, a charge the card requires made along the engine's own path, fly/climb speeds and no-provoke as conditions
// 7 (Update 1, S4): resources, usage, pools and items — a use is REFUNDED after the outcome is known (`PowerDef.notExpended`, the Reliable rule generalized), an augment tier is paid for out of `usage.pools.pp` and REPLACES the base card's lines for that use, a versatile weapon adds +1 damage with the off hand empty and a defensive weapon +1 AC beside another weapon, a consumable spends a charge and a `load minor` weapon spends a minor to reload

function assertId(id: string, what: string): void {
  if (!id || typeof id !== 'string') throw new Error(`[combat] ${what} needs a string id`);
  if (/^\d+$/.test(id)) throw new Error(`[combat] ${what} id "${id}" is integer-like; use an opaque id (object key order would break determinism)`);
}

export function freshActions(actionPoints: number) {
  return {
    standard: 1, move: 1, minor: 1,
    immediateUsedRound: null as number | null,
    oaUsedThisTurnAgainst: [] as string[],
    actionPoints,
    apUsedThisEncounter: false,
    freeUsedThisTurn: [] as string[],
    charged: false,
    ran: false,
    moveInProgress: null as null,
    delaying: false,
    readied: null as null,
  };
}

export function freshHistory() {
  return {
    attacksThisTurn: 0,
    movedThisTurn: false,
    shiftedThisTurn: false,
    squaresMovedThisTurn: 0,
    designationDiceUsedRound: {} as Record<string, number>,
    sneakUsedRound: null as number | null,
    secondWindUsed: false,
    powersUsedThisRound: [] as string[],
    powersUsedThisTurn: [] as string[],
    lastAttackedBy: null as string | null,
    engagedMarkedThisTurn: false,
    lastDamagedRound: null as number | null,
    triggersFiredThisTurn: [] as string[],
    triggersFiredThisRound: [] as string[],
    triggersFiredThisEncounter: [] as string[],
    firstBloodiedRound: null as number | null,
    turnStartedRound: null as number | null,
  };
}

function freshPassives(p?: Partial<Passives>): Passives {
  return {
    auras: p?.auras ?? [],
    regeneration: p?.regeneration ?? null,
    resist: p?.resist ?? [],
    vulnerable: p?.vulnerable ?? [],
    immune: p?.immune ?? [],
    traits: p?.traits ?? [],
    triggers: p?.triggers ?? [],
    features: p?.features ?? [],
    ...(p?.senseRanges ? { senseRanges: { ...p.senseRanges } } : {}),
    ...(p?.vision ? { vision: p.vision } : {}),
    ...(p?.basicStandIns?.length ? { basicStandIns: p.basicStandIns.map(s => ({ ...s })) } : {}),
    ...(p?.noProvokeAttacks?.length ? { noProvokeAttacks: p.noProvokeAttacks.map(s => ({ ...s })) } : {}),
    ...(p?.forcedMoveProne?.length ? { forcedMoveProne: p.forcedMoveProne.map(s => ({ ...s })) } : {}),
    ...(p?.critRange ? { critRange: p.critRange } : {}),
    ...(p?.secondWindAction ? { secondWindAction: p.secondWindAction } : {}),
    ...(p?.saveBonuses ? { saveBonuses: p.saveBonuses } : {}),
    ...(p?.companionAuras?.length ? { companionAuras: p.companionAuras.map(a => ({ ...a })) } : {}),
    ...(p?.companionModifiers?.length ? { companionModifiers: p.companionModifiers.map(m => ({ ...m })) } : {}),
    // 0.8.353 (O-MOVE-HEADS): Fanatical Aura, Swarming Wretches (engine/provokingActs1106.ts).
    ...(p?.provokeTraits?.length ? { provokeTraits: p.provokeTraits.map(t => ({ ...t })) } : {}),
  };
}

function otherSide(side: Side): Side { return side === 'party' ? 'enemy' : 'party'; }

/** Shared use pools (PowerUsage.pool → uses left), sized by the largest `uses` among the pool's powers.
 *  Update 1 (S4, resource.powerPoints): the psionic pool 'pp' is sized by `PcSetup.powerPoints` instead —
 *  the augments of an Augmentable power draw on it and the power itself never expends. */
function poolsOf(powers: PcSetup['powers'], powerPoints?: number): Record<string, number> | null {
  const out: Record<string, number> = {};
  for (const def of powers) if (def.usage.kind === 'encounter' && def.usage.pool) out[def.usage.pool] = Math.max(out[def.usage.pool] ?? 0, def.usage.uses ?? 1);
  if (powerPoints != null && powerPoints > 0) out['pp'] = Math.max(out['pp'] ?? 0, powerPoints);
  return Object.keys(out).length ? out : null;
}

/**
 * Update 1 (S4, resource.usage): how many uses a power starts with. An encounter power's `uses` already
 * seeded this; a daily's `uses` ("you can use this power twice per day") and `usesAbility` ("a number of
 * times per day equal to your Wisdom modifier, minimum 1") and a consumable's `charges` seed it the same
 * way. Null = the ordinary one-and-done: `expended` alone carries it.
 */
export function usesAtSetup(def: PowerDef, abilities?: Record<AbilityKey, number>): number | null {
  const u = def.usage;
  if (u.kind === 'encounter' && !u.pool && (u.uses ?? 1) > 1) return u.uses!;
  if (u.kind === 'daily') {
    if (u.usesAbility && abilities) return Math.max(1, Math.floor((abilities[u.usesAbility] - 10) / 2));
    if ((u.uses ?? 1) > 1) return u.uses!;
    return null;
  }
  if (u.kind === 'consumable') return Math.max(1, u.charges ?? 1);
  return null;
}

/**
 * Update 1 (S4, item.weaponProperty): the printed weapon properties that are standing facts of the
 * LOADOUT rather than of a swing, as modifiers the defence stack already reads. Today that is
 * `defensive`: +1 AC while a weapon (never a shield) is held in the other hand (PH p.218). `versatile`
 * belongs to the damage roll, `heavyThrown` / `lightThrown` to the ranged basic attack, `load` to the
 * action the shot costs — each is read where it applies, none by the weapon's name.
 */
export function weaponPropertyModifiers(weapon: WeaponInfo | null | undefined, offHand: WeaponInfo | null | undefined, shield: unknown): Modifier[] {
  const otherHandHasWeapon = !!offHand && !offHand.shield && !shield;
  const mainHandHasWeapon = !!weapon && !weapon.shield;
  const out: Modifier[] = [];
  if ((weapon?.defensive && otherHandHasWeapon) || (offHand?.defensive && !offHand.shield && mainHandHasWeapon)) {
    out.push({ source: `${(weapon?.defensive ? weapon : offHand)!.name} (defensive)`, applies: 'defense', type: 'untyped', value: 1, predicate: { kind: 'always' }, defenses: ['ac'] });
  }
  return out;
}

/**
 * Update 1 (S4, item.weaponProperty): the ranged basic attack a weapon affords, from the item's own data.
 * A heavy thrown weapon throws off Strength, a light thrown one off Dexterity, and a weapon that is simply
 * ranged (a bow, a crossbow) shoots off Dexterity; `ranged` carries the printed distances. Null when the
 * weapon has no ranged mode at all.
 */
export function rangedBasicFromWeapon(weapon: WeaponInfo | null | undefined): { range: number; long: number; ability: AbilityKey } | null {
  if (!weapon?.ranged) return null;
  const ability: AbilityKey = weapon.heavyThrown ? 'str' : 'dex';
  return { range: weapon.ranged.normal, long: weapon.ranged.long, ability };
}

/**
 * 0.8.295 (schema 64, a user's second Fading Strike report): a weapon that is RANGED, not merely throwable.
 * A "Melee or Ranged weapon" card follows the weapon in hand — a bow, a crossbow or a sling makes it the ranged
 * attack; a dagger, a javelin or a handaxe is a melee weapon that can also be thrown, and keeps the card melee (the
 * throw is the weapon's own ranged basic attack, `rangedBasicFromWeapon`). Before, any printed range made the card
 * ranged, so a dagger ranger's Fading Strike shot point-blank and provoked.
 */
export function isRangedWeapon(weapon: WeaponInfo | null | undefined): boolean {
  if (!weapon?.ranged) return false;
  if (weapon.heavyThrown || weapon.lightThrown) return false;
  if (weapon.properties?.some(p => /\bthrown\b/i.test(p))) return false;
  if (weapon.groups?.some(g => /\b(?:bow|crossbow|sling)\b/i.test(g))) return true;
  // A fixture or an offline seat with no card: the printed thrown weapons by name.
  if (/\b(?:dagger|dart|shuriken|javelin|handaxe|throwing hammer|net)\b/i.test(weapon.name)) return false;
  return true;
}

/**
 * 0.8.309: the AREA a "Melee or Ranged weapon" card takes from the weapon in hand — one definition, used both at
 * Start (heroSetup) and when the hands change (`rebindDualWeaponCards`). The compiler cannot know the weapon, so
 * its ranged half is the generic placeholder "Ranged weapon" reads as: 10/20. The attack's own legality has
 * substituted the wielded weapon's distances since schema 62 (`rangedRange`), but every OTHER reader takes
 * `area.range` at face value — the brain's and the hero bot's move-into-range planning, the VTT's range ring, the
 * reach an attack on an object or a door is measured with — so a longbow ranger's Twin Strike planned and drew at
 * 10/20 instead of 20/40 until something made them swap weapons. Binding the area here makes those agree.
 */
export function dualWeaponArea(weapon: WeaponInfo | null | undefined): AreaSpec {
  return weapon?.ranged && isRangedWeapon(weapon)
    ? { kind: 'ranged', range: weapon.ranged.normal, long: weapon.ranged.long, weapon: true }
    : { kind: 'melee', reach: weapon?.reach ?? 1, weapon: true };
}

/**
 * 0.8.317 (E1, the 0.8.308/0.8.309 residual "the delve's range is the generic 10/20, not the longbow's 20/40"): a
 * WEAPON ranged area as the weapon in hand makes it. "Ranged weapon" compiles to the generic 10/20 because the
 * compiler cannot know what is held; the attack's own legality has always measured with the weapon's distances
 * (`rangedRange`, engine/attack.ts), and 0.8.309 bound the dual "Melee or Ranged weapon" cards at Start — but a plain
 * "Ranged weapon" card (Nimble Strike, Careful Attack's ranged sibling, every archer's at-will) still reached the
 * seat as 10/20: the range the bar showed and the targeting fallback measured were not the bow's. One definition,
 * read by the view and by the attack alike; it follows a swap because it is computed, not stored.
 */
export function weaponRangedArea(area: AreaSpec, weapon: WeaponInfo | null | undefined): AreaSpec {
  if (area.kind !== 'ranged' || !area.weapon || !weapon?.ranged) return area;
  return { ...area, range: weapon.ranged.normal, long: weapon.ranged.long };
}

/**
 * 0.8.319 (IeWqW2A9CkdMkO2xfczP — "I switched to a sling, but I couldn't make an attack because it said
 * ranged basic attack isn't on my card"): every character has a ranged basic attack, made with a ranged or a thrown
 * weapon in hand (PH p.287). The seat synthesized one at Start only when the weapon THEN in hand had a ranged mode,
 * so a fighter who drew a sling later had no card to use. A hero's ranged basic attack is now seated whatever is
 * held and follows the hands (`PowerDef.weaponBound`): the hand holding a ranged or thrown weapon (the main hand
 * first, then a weapon in the off hand), re-bound on every `SwapWeapon`.
 */
export function rangedBasicHand(weapon: WeaponInfo | null | undefined, offHand: WeaponInfo | null | undefined, opts?: BasicHandOpts): { weapon: WeaponInfo; hand: 'main' | 'offHand' } | null {
  // 0.8.331 (5q7iSrscb83CUyYVhOXR #6/#15): the off hand's weapon makes the attack only when it can be attacked
  // with there (`offHandAttackRefusal`, the Off-Hand property), and the seat may name the hand (`opts.prefer`).
  const main = weapon && !weapon.shield && rangedBasicFromWeapon(weapon) ? { weapon, hand: 'main' as const } : null;
  const off = offHand && !offHand.shield && rangedBasicFromWeapon(offHand) && !offHandAttackRefusal(weapon, offHand, opts?.features)
    ? { weapon: offHand, hand: 'offHand' as const } : null;
  if (opts?.prefer === 'offHand' && off) return off;
  return main ?? off;
}

/** 0.8.319: what a bound ranged basic attack adds for the weapon it is made with — the ability (Strength for a heavy
 *  thrown weapon, else Dexterity), the weapon's proficiency bonus (+2 when the card printed none, the seat's guess)
 *  and its enhancement. `weaponBound.base` is the card's total less exactly this. */
export function rangedBasicWeaponPart(weapon: WeaponInfo, abilities: Record<AbilityKey, number>): number {
  const mode = rangedBasicFromWeapon(weapon);
  const score = abilities[mode?.ability ?? 'dex'] ?? 10;
  return Math.floor((score - 10) / 2) + (weapon.proficiency ?? 2) + (weapon.enhancement ?? 0);
}

/** 0.8.319: bind a hero's ranged basic attack to the hands — its range, its attack total, the ability its damage adds
 *  and the hand it is made with. With no ranged or thrown weapon held the card keeps its last binding and the use is
 *  refused (`rangedBasicRefusal`). A card without `weaponBound` (a monster's, a fixture's) is untouched. */
export function bindRangedBasic(def: PowerDef, weapon: WeaponInfo | null | undefined, offHand: WeaponInfo | null | undefined, abilities: Record<AbilityKey, number>, opts?: BasicHandOpts): void {
  if (!def.weaponBound) return;
  const held = rangedBasicHand(weapon, offHand, opts);
  const mode = held ? rangedBasicFromWeapon(held.weapon) : null;
  if (!held || !mode) return;
  def.area = { kind: 'ranged', range: mode.range, long: mode.long, weapon: true };
  if (def.attack) {
    const { hand: _hand, ...attack } = def.attack;
    def.attack = { ...attack, kind: 'ranged', bonus: def.weaponBound.base + rangedBasicWeaponPart(held.weapon, abilities), ...(held.hand === 'offHand' ? { hand: 'offHand' as const } : {}) };
  }
  // The damage the card rolls from the weapon ("1[W] + Dexterity modifier") adds the bound ability and rolls the bound
  // hand's die. A number the sheet resolved for the weapon held at Start stays that number.
  const first = def.hit.findIndex(e => e.kind === 'damage' && (e.who == null || e.who === 'target'));
  const dmg = first >= 0 ? def.hit[first] : null;
  if (dmg && dmg.kind === 'damage' && (dmg.damage.weaponDice || dmg.damage.weaponTerms?.length)) {
    const { hand: _dmgHand, ...spec } = dmg.damage;
    const damage = { ...spec, ...(spec.ability ? { ability: mode.ability } : {}), ...(held.hand === 'offHand' ? { hand: 'offHand' as const } : {}) };
    def.hit = def.hit.map((e, i) => (i === first ? { ...dmg, damage } : e));
  }
}

/** 0.8.319: why a bound ranged basic attack cannot be made with what is in hand — null while a ranged or thrown weapon
 *  is held (or the card is not bound). */
export function rangedBasicRefusal(c: { weapon?: WeaponInfo | null; offHand?: WeaponInfo | null; passives?: { features?: readonly string[] } }, def: PowerDef): string | null {
  const features = c.passives?.features;
  if (!def.weaponBound || rangedBasicHand(c.weapon, c.offHand, { features })) return null;
  // 0.8.331: a ranged weapon in the off hand that cannot be attacked with there says why (the Off-Hand property).
  const offWhy = c.offHand && !c.offHand.shield && rangedBasicFromWeapon(c.offHand) ? offHandAttackRefusal(c.weapon, c.offHand, features) : null;
  if (offWhy) return `${def.name}: ${offWhy}`;
  const held = [c.weapon, c.offHand].filter((w): w is WeaponInfo => !!w && !w.shield).map(w => w.name);
  return `${def.name} needs a ranged or thrown weapon in hand${held.length ? ` (${held.join(' and ')} ${held.length > 1 ? 'have' : 'has'} no range)` : ''}`;
}

/** The bookkeeping block: the item-daily budget, the milestones and the use pools with their maxima. */
function usageBlock(powers: PcSetup['powers'], itemDailiesUsed: number, milestones: number, powerPoints?: number, chosen?: Record<string, string> | null): Combatant['usage'] {
  const pools = poolsOf(powers, powerPoints);
  return { itemDailiesUsed, milestones, ...(pools ? { pools, poolMax: { ...pools } } : {}), ...(chosen ? { chosen } : {}) };
}

/**
 * Update 2 (W1-MAGE): the day's choices a seat sits down with (`Combatant.usage.chosen`) — the ones the setup names
 * (`groupChoices`: a campaign table's prepared spells), then, for a group with none named, the choice of a card that
 * arrives already used (a spell cast before this fight is the spell prepared). An entry naming no card here is dropped.
 */
export function seedGroupChoices(powers: PcSetup['powers'], expended: string[] | undefined, named: Record<string, string> | undefined): Record<string, string> | null {
  const out: Record<string, string> = {};
  const has = (group: string, choice: string): boolean => powers.some(p => p.variantGroup === group && p.groupChoice === choice);
  for (const [group, choice] of Object.entries(named ?? {})) if (has(group, choice)) out[group] = choice;
  const ex = new Set(expended ?? []);
  for (const p of powers) if (p.variantGroup && p.groupChoice && ex.has(p.id) && !out[p.variantGroup]) out[p.variantGroup] = p.groupChoice;
  return Object.keys(out).length ? out : null;
}

function instancePowers(powers: PcSetup['powers'], expended: string[] | undefined, abilities?: Record<AbilityKey, number>, spent?: Record<string, number>): PowerInstance[] {
  const ex = new Set(expended ?? []);
  return powers.map(def => {
    const uses = usesAtSetup(def, abilities);
    // Update 2 (C4): some of a several-use card's uses may be spent already (a consumable's count is its own stock,
    // never read from here).
    const gone = uses != null && def.usage.kind !== 'consumable' ? Math.max(0, Math.floor(Number(spent?.[def.id] ?? 0)) || 0) : 0;
    const left = uses != null ? (ex.has(def.id) ? 0 : Math.max(0, uses - gone)) : null;
    return {
      def,
      expended: ex.has(def.id) || (left === 0 && gone > 0),
      ...(left != null ? { usesLeft: left } : {}),
      sustaining: null,
    };
  });
}

export function buildCombatant(setup: CombatantSetup, battlefield: Battlefield): Combatant {
  assertId(setup.id, 'combatant');
  const room = setup.roomId ? battlefield.rooms.find(r => r.id === setup.roomId) ?? null : null;
  const size: CreatureSize = (setup as MonsterSetup).size ?? (setup as PcSetup).size ?? 'medium';
  const level = setup.level;
  const halfLevel = Math.floor(level / 2);

  if (setup.kind === 'monster') {
    const m = setup;
    const ap = m.actionPoints ?? (m.groupRole === 'elite' ? 1 : m.groupRole === 'solo' ? 2 : 0);
    const saveBonus = m.saveBonus ?? (m.groupRole === 'elite' ? 2 : m.groupRole === 'solo' ? 5 : 0);
    const alerted = m.alerted ?? (room ? room.status === 'alerted' : true);
    const visible = !m.hidden && alerted;
    return {
      id: m.id, name: m.name, side: m.side, controller: m.controller, kind: 'monster',
      role: m.role, groupRole: m.groupRole, level, size, sizeCells: SIZE_CELLS[size],
      reach: m.reach ?? 1, speed: m.speed, speeds: m.speeds ?? {}, pos: { ...m.pos },
      hp: m.hp ?? m.maxHp, maxHp: m.maxHp, tempHp: 0,
      bloodiedValue: Math.floor(m.maxHp / 2),
      surges: Math.max(0, (m.surges ?? 0) - (m.surgesUsed ?? 0)),
      surgesPerDay: m.surges ?? 0, surgeValue: m.surgeValue ?? Math.floor(m.maxHp / 4),
      defenses: { ...m.defenses }, saveBonus,
      abilities: m.abilities ?? { str: 10, con: 10, dex: 10, int: 10, wis: 10, cha: 10 },
      halfLevel, skills: m.skills ?? {},
      initiativeBonus: m.initiativeBonus ?? halfLevel + Math.floor(((m.abilities?.dex ?? 10) - 10) / 2),
      perception: m.perception ?? halfLevel + Math.floor(((m.abilities?.wis ?? 10) - 10) / 2),
      ...(m.stealth != null ? { stealth: m.stealth } : {}),
      conditions: [],
      marks: { markedBy: null, feature: null, effectId: null },
      designations: { quarryOf: null, cursedBy: [], oathOf: null, shroudsBy: [] },
      actions: freshActions(ap),
      powers: instancePowers(m.powers, m.expendedPowerIds, m.abilities),
      passives: freshPassives(m.passives),
      status: {
        dying: false, deathFailures: 0, stable: false, dead: false, hidden: !!m.hidden,
        seenBy: visible ? [m.side, otherSide(m.side)] : [m.side],
        alerted, awareOf: [], grabbing: [],
      },
      modifiers: m.modifiers ? m.modifiers.map(x => ({ ...x })) : [],
      usage: usageBlock(m.powers, 0, 0),
      weapon: null, offHand: null, implement: null,
      roomId: m.roomId ?? null,
      ownerId: m.ownerId ?? null,
      ...(m.companion ? { companion: { ...m.companion } } : {}),
      history: freshHistory(),
      ...(m.xp != null ? { xp: m.xp } : {}),
      ...(m.stationary ? { stationary: true } : {}),
      ...(m.patrol && m.patrol.route.length >= 2 ? { patrol: { route: m.patrol.route.map(c => ({ x: c.x, y: c.y })), i: Math.max(0, Math.min(m.patrol.route.length - 1, m.patrol.i)), dir: m.patrol.dir === -1 ? -1 as const : 1 as const, ...(m.patrol.squeeze ? { squeeze: true } : {}) } } : {}),
      ...(m.creatureType ? { creatureType: m.creatureType } : {}),
    };
  }

  const p = setup;
  const passives = freshPassives({
    auras: p.auras, regeneration: p.regeneration ?? null,
    resist: p.resist, vulnerable: p.vulnerable, immune: p.immune,
    traits: p.traits, triggers: p.triggers, features: p.features,
    ...(p.basicStandIns?.length ? { basicStandIns: p.basicStandIns } : {}),
    ...(p.noProvokeAttacks?.length ? { noProvokeAttacks: p.noProvokeAttacks } : {}),
    ...(p.forcedMoveProne?.length ? { forcedMoveProne: p.forcedMoveProne } : {}),
    ...(p.critRange ? { critRange: p.critRange } : {}),
    ...(p.secondWindAction ? { secondWindAction: p.secondWindAction } : {}),
    ...(p.companionAuras?.length ? { companionAuras: p.companionAuras } : {}),
    ...(p.companionModifiers?.length ? { companionModifiers: p.companionModifiers } : {}),
    // 0.8.353 (O-ITEMS2, plan decision 11): the race's Vision (heroSetup reads it off the race's own entry).
    ...(p.vision ? { vision: p.vision } : {}),
  });
  const c: Combatant = {
    id: p.id, name: p.name, side: p.side, controller: p.controller, kind: p.kind,
    role: p.role ?? null, className: p.className ?? null, groupRole: 'standard', level, size, sizeCells: SIZE_CELLS[size],
    reach: p.reach ?? 1, speed: p.speed, speeds: p.speeds ?? {}, pos: { ...p.pos },
    hp: p.hp ?? p.maxHp, maxHp: p.maxHp, tempHp: p.tempHp ?? 0,
    bloodiedValue: Math.floor(p.maxHp / 2),
    surges: Math.max(0, p.surges - (p.surgesUsed ?? 0)), surgesPerDay: p.surges, surgeValue: p.surgeValue,
    defenses: { ...p.defenses },
    ...(p.beastFormDefenses ? { beastFormDefenses: { ...p.beastFormDefenses } } : {}),
    saveBonus: p.saveBonus ?? 0,
    abilities: { ...p.abilities }, halfLevel, skills: p.skills ?? {},
    // 0.8.351 (O-FLIGHT): the training "Trained only" checks read (Acrobatics against a fall).
    ...(p.trainedSkills?.length ? { trainedSkills: [...p.trainedSkills] } : {}),
    initiativeBonus: p.initiativeBonus ?? halfLevel + Math.floor((p.abilities.dex - 10) / 2),
    perception: p.perception ?? (p.skills?.['Perception'] ?? halfLevel + Math.floor((p.abilities.wis - 10) / 2)),
    conditions: [],
    marks: { markedBy: null, feature: null, effectId: null },
    designations: { quarryOf: null, cursedBy: [], oathOf: null, shroudsBy: [] },
    actions: freshActions(p.actionPoints ?? 1),
    powers: instancePowers(p.powers, p.expendedPowerIds, p.abilities, p.powerUsesSpent),
    passives,
    status: {
      dying: false, deathFailures: p.deathFailures ?? 0, stable: false, dead: false, hidden: !!p.hidden,
      seenBy: p.hidden ? [p.side] : [p.side, otherSide(p.side)],
      alerted: true, awareOf: [], grabbing: [],
    },
    // S4 (item.weaponProperty): `defensive` is a standing fact of the loadout, so it joins the defence stack
    // as a modifier the moment the combatant is built — never a rule keyed on a weapon's name.
    // 0.8.318: a builder seat's defenses already count it (the sheet's AC), so it is added only to hand-set ones —
    // a short sword and parrying dagger came out at AC 39 where the sheet and the offline Character Builder say 38.
    modifiers: [...(p.modifiers ?? []), ...(p.defensesIncludeLoadout ? [] : weaponPropertyModifiers(p.weapon, p.offHand, p.shield))],
    usage: usageBlock(p.powers, p.itemDailiesUsed ?? 0, p.milestones ?? 0, p.powerPoints, seedGroupChoices(p.powers, p.expendedPowerIds, p.groupChoices)),
    weapon: p.weapon ?? null, offHand: p.offHand ?? null, implement: p.implement ?? null,
    ...(p.unarmedDie ? { unarmedDie: p.unarmedDie } : {}),
    ...(p.unarmedHighCrit ? { unarmedHighCrit: true } : {}),
    // 0.8.353 (O-GEAR2): the empty hand's brutal / reach, and the weapon grants the engine re-reads on a hands change.
    ...(p.unarmedBrutal ? { unarmedBrutal: p.unarmedBrutal } : {}),
    ...(p.unarmedReach && p.unarmedReach > 1 ? { unarmedReach: p.unarmedReach } : {}),
    ...(p.weaponGrants?.length ? { weaponGrants: p.weaponGrants.map(g => ({ ...g })) } : {}),
    ...(p.implementResolved !== undefined ? { implementResolved: p.implementResolved } : {}),
    ...(p.armorCategory != null ? { armorCategory: p.armorCategory } : {}),
    ...(p.armorType != null ? { armorType: p.armorType } : {}),
    ...(p.shield != null ? { shield: p.shield } : {}),
    characterId: p.characterId ?? null,
    roomId: p.roomId ?? null,
    ownerId: null,
    history: freshHistory(),
    ...(p.consumables ? { consumables: p.consumables } : {}),
    ...(p.creatureType ? { creatureType: p.creatureType } : {}),
    ...(p.race ? { race: p.race.toLowerCase() } : {}),
  };
  if (p.hp != null && p.hp <= 0) {
    c.status.dying = true;
  }
  // 0.8.331 (Two-Fisted Shooter): a feature that makes the off hand's weapon one it can attack with is known only once the
  // features are compiled — the seat bound its ranged basic attack before them, so it is bound again here.
  // 0.8.353 (O-LEADERS2): the per-encounter counts a feature changes (Manifest the Divine, Glorious Channeler, Artificer's Belt).
  applyStandingUses1106(c);
  if (passives.features.some(f => f.startsWith(OFF_HAND_WEAPON_FEATURE))) {
    for (const inst of c.powers) {
      if (!inst.def.weaponBound) continue;
      inst.def = { ...inst.def };
      bindRangedBasic(inst.def, c.weapon, c.offHand, c.abilities, { features: passives.features });
    }
  }
  return c;
}

/** The stationary attacker behind a trap object (shares the object's id).
 *
 *  A PLATE's attacker is invisible to every other rule and acts only when
 *  `springTrap` hands it its power. A TURRET (`trap.trigger === 'initiative'`)
 *  is the same creature with three differences: it carries its object's
 *  room, it rolls initiative with that room (`acts: true`), and it is
 *  visible — a statue, not an ambush. */
export function buildTrapAttacker(o: EncounterObject): Combatant {
  const trap = o.trap!;
  const level = typeof o.data?.level === 'number' ? o.data.level : 1;
  const turret = trap.trigger === 'initiative';
  const initiativeBonus = turret && typeof o.data?.initiativeBonus === 'number' ? o.data.initiativeBonus : 0;
  const anchor = o.cells[0] ?? { x: 0, y: 0 };
  const extent = o.cells.reduce((m, c) => Math.max(m, Math.abs(c.x - anchor.x), Math.abs(c.y - anchor.y)), 0);
  const power = trap.attackBonus != null && trap.power.attack && trap.power.attack.bonus !== trap.attackBonus
    ? { ...trap.power, attack: { ...trap.power.attack, bonus: trap.attackBonus } }
    : trap.power;
  // The hit points live on the OBJECT (AttackObject damages it); the
  // combatant mirrors the maximum so the wound read has a scale.
  const hp = turret ? Math.max(1, o.maxHp ?? o.hp ?? 1) : 1;
  return {
    id: o.id, name: o.label, side: 'enemy', controller: 'brain', kind: 'object',
    role: 'trap', groupRole: 'standard', level, size: 'medium', sizeCells: 1,
    reach: Math.max(1, extent + 1), speed: 0, speeds: {}, pos: { x: anchor.x, y: anchor.y, elev: 0 },
    hp, maxHp: hp, tempHp: 0, bloodiedValue: turret ? Math.floor(hp / 2) : 0,
    surges: 0, surgesPerDay: 0, surgeValue: 0,
    defenses: { ...(o.defenses ?? { ac: 10, fort: 10, ref: 10, will: 10 }) }, saveBonus: 0,
    abilities: { str: 10, con: 10, dex: 10, int: 10, wis: 10, cha: 10 },
    halfLevel: Math.floor(level / 2), skills: {},
    initiativeBonus, perception: 0,
    conditions: [],
    marks: { markedBy: null, feature: null, effectId: null },
    designations: { quarryOf: null, cursedBy: [], oathOf: null, shroudsBy: [] },
    actions: freshActions(0),
    powers: instancePowers([structuredClone(power)], undefined),
    passives: freshPassives(),
    status: {
      dying: false, deathFailures: 0, stable: false, dead: false, hidden: !turret,
      seenBy: ['enemy'], alerted: !turret, awareOf: [], grabbing: [],
    },
    modifiers: [],
    usage: { itemDailiesUsed: 0, milestones: 0 },
    weapon: null, offHand: null, implement: null,
    roomId: turret ? o.roomId ?? null : null, ownerId: null,
    history: freshHistory(),
    stationary: true,
    ...(turret ? { acts: true } : {}),
  };
}

/** pass69 (object targets) — the DMG's object statistics, used ONLY when a generator
 *  object declares hit points and carries no `defenses` of its own. Today nothing does:
 *  the Ward-stone copies AC/Fort/Ref/Will off its statblock (`mapToEncounter`) and a
 *  turret carries its payload's, and the contract is to keep whatever the generator
 *  assigned. This is the fallback so a homebrew object with hit points and no stats is
 *  still attackable rather than invulnerable.
 *
 *  Shape per the DMG "Object Statistics" table: the bigger an object is the easier it is
 *  to hit and the harder it is to break — AC and Reflex fall with size, Fortitude rises.
 *  Reflex is `5 + level` for a medium object (the delve's own convention, and the figure
 *  the lane brief named). These are a DOCUMENTED DEFAULT, not a transcription of the
 *  table: check them against the book before any published content leans on them.
 *
 *  DMG: an object has no Will defense (see `objectHasDefense` in engine/attack.ts — an
 *  attack against an object's Will is refused, whatever a copied statblock says). */
const OBJECT_STATS: Record<'small' | 'medium' | 'large' | 'huge', { ac: number; fort: number }> = {
  small: { ac: 8, fort: 8 },
  medium: { ac: 6, fort: 10 },
  large: { ac: 5, fort: 12 },
  huge: { ac: 4, fort: 14 },
};

/** The footprint of an object: its cells' bounding box, as a square. */
function objectFootprint(o: EncounterObject): { pos: { x: number; y: number; elev: number }; sizeCells: number } {
  const cells = o.cells.length ? o.cells : [{ x: 0, y: 0 }];
  const x0 = Math.min(...cells.map(c => c.x));
  const y0 = Math.min(...cells.map(c => c.y));
  const x1 = Math.max(...cells.map(c => c.x));
  const y1 = Math.max(...cells.map(c => c.y));
  return { pos: { x: x0, y: y0, elev: 0 }, sizeCells: Math.max(1, Math.max(x1 - x0, y1 - y0) + 1) };
}

/**
 * pass69 (object targets) — a DESTRUCTIBLE delve object as a combatant.
 *
 * The three 09-07 reports (`FpEwntQeCzR61319qS9o` "no such target, proving ward",
 * `ay6jCbEucil62Z7dQ8tH` arrow turret, `0tzBnRmYuL6SP9RaR7eQ` "ward stone heals itself")
 * are one cause: a ward stone lived only in `state.objects`, so the attack path — which
 * only looks in `state.combatants` — reported it as absent, and the presentation mirror
 * copied the object record's untouched hit points back over the token every pass.
 *
 * Every object that declares hit points and is NOT a trap's attacker now gets a row of
 * `kind: 'object'` under its own id, with `objectTarget: true`. What that row is and is
 * not, and where each rule already lives:
 *   - a legal target for an attack whose target line admits objects, and for a basic
 *     attack (RC "Attacking Objects") — `planTargets` / `admitsObjects`, attack.ts;
 *   - damaged through the normal intake with an object's immunities — `applyDamage`,
 *     effects.ts, which also writes the result back to `state.objects` so `view()`, the
 *     feed and the map mirror all read one number;
 *   - destroyed at 0 hit points: `status.removed`, `object.destroyed`, and with that the
 *     ward's buff ends (attack.ts checks `!o.destroyed`) and a turret retires
 *     (`retireSpentTurrets`);
 *   - never in the initiative order (`stationary`, and `acts` is never set);
 *   - never an OA taker, never a flanker, never occupying or blocking a square, never in
 *     an adjacency rider, never counted by `checkEncounterEnd` — every one of those rules
 *     already tests `kind === 'object'`, which is why the row carries side 'enemy' rather
 *     than a new Side value: the neutrality is in the kind, and adding a fourth Side
 *     would ripple through view, redaction, the brain and the victory test for no rule.
 *
 * A trap's stationary attacker (`buildTrapAttacker`) does NOT get this flag and keeps its
 * Session D behaviour byte for byte: untargetable, undamageable, `AttackObject` only.
 */
export function buildObjectCombatant(o: EncounterObject): Combatant {
  const level = typeof o.data?.level === 'number' ? o.data.level : 1;
  const { pos, sizeCells } = objectFootprint(o);
  const size: Combatant['size'] = sizeCells >= 4 ? 'gargantuan' : sizeCells === 3 ? 'huge' : sizeCells === 2 ? 'large' : 'medium';
  const statKey = size === 'medium' ? 'medium' : size === 'large' ? 'large' : 'huge';
  const fallback = OBJECT_STATS[statKey];
  const defenses: Record<DefenseKey, number> = o.defenses
    ? { ...o.defenses }
    : { ac: fallback.ac, fort: fallback.fort, ref: 5 + level, will: 0 };
  const maxHp = Math.max(1, o.maxHp ?? o.hp ?? 1);
  const hp = Math.max(0, Math.min(maxHp, o.hp ?? maxHp));
  return {
    id: o.id, name: o.label, side: 'enemy', controller: 'brain', kind: 'object',
    role: 'object', groupRole: 'standard', level, size, sizeCells,
    reach: 0, speed: 0, speeds: {}, pos,
    hp, maxHp, tempHp: 0, bloodiedValue: Math.floor(maxHp / 2),
    surges: 0, surgesPerDay: 0, surgeValue: 0,
    defenses, saveBonus: 0,
    abilities: { str: 10, con: 10, dex: 10, int: 10, wis: 10, cha: 10 },
    halfLevel: Math.floor(level / 2), skills: {},
    initiativeBonus: 0, perception: 0,
    conditions: [],
    marks: { markedBy: null, feature: null, effectId: null },
    designations: { quarryOf: null, cursedBy: [], oathOf: null, shroudsBy: [] },
    actions: freshActions(0),
    powers: [],
    passives: freshPassives(),
    status: {
      dying: false, deathFailures: 0, stable: false, dead: false, hidden: !!o.hidden,
      // A stone in the open is seen by both sides from the start; a HIDDEN object is
      // the exploration sweep's business and stays unseen until it is found. `alerted`
      // keeps `checkContact` off it — a wall raises no alarm and emits no `Seen`.
      seenBy: o.hidden ? ['enemy'] : ['party', 'enemy'],
      alerted: true, awareOf: [], grabbing: [],
      ...(o.destroyed ? { removed: true } : {}),
    },
    modifiers: [],
    usage: { itemDailiesUsed: 0, milestones: 0 },
    weapon: null, offHand: null, implement: null,
    roomId: o.roomId ?? null, ownerId: null,
    history: freshHistory(),
    stationary: true,
    objectTarget: true,
  };
}

export function createEncounter(setup: EncounterSetup): EncounterState {
  const battlefield: Battlefield = {
    ...setup.battlefield,
    blocked: [...setup.battlefield.blocked],
    difficult: [...setup.battlefield.difficult],
    hazard: [...setup.battlefield.hazard],
    cover: [...setup.battlefield.cover],
    superiorCover: [...setup.battlefield.superiorCover],
    doors: setup.battlefield.doors.map(d => ({ ...d, cells: d.cells.map(c => ({ ...c })) })),
    rooms: setup.battlefield.rooms.map(r => ({ ...r, cells: [...r.cells], members: [...r.members] })),
  };
  const combatants: Record<string, Combatant> = {};
  for (const cs of setup.combatants) {
    if (combatants[cs.id]) throw new Error(`[combat] duplicate combatant id ${cs.id}`);
    combatants[cs.id] = buildCombatant(cs, battlefield);
    // 0.8.351 (V-TABLE-B, plan decision 26): a campaign table seats the creatures of its other floors AWAY — in the roster
    // (hit points, conditions, and initiative once they arrive) but off this floor's board, out of every reading of it.
    if (cs.away != null) { combatants[cs.id].status.away = cs.away; combatants[cs.id].status.removed = true; }
    // 0.8.367 (lane C follow-up): a height in the air it sits down at (a campaign table's by-hand Fly, `CombatantSetupBase.altitude`).
    if (typeof cs.altitude === 'number' && Number.isFinite(cs.altitude) && cs.altitude >= 1) combatants[cs.id].altitude = Math.floor(cs.altitude);
    // S7 (summon.spiritCompanion): the creatures a hero's sheet owns (the ranger's beast, the sentinel's animal)
    // are seated beside the hero, owned by it, acting on its turn unless the setup says otherwise.
    if (cs.kind !== 'monster') {
      for (const comp of cs.companions ?? []) {
        if (combatants[comp.id]) throw new Error(`[combat] duplicate combatant id ${comp.id}`);
        combatants[comp.id] = buildCombatant({ ...comp, ownerId: cs.id, side: comp.side ?? cs.side, companion: comp.companion ?? { kind: 'beast', acts: 'ownersTurn' }, modifiers: [...(comp.modifiers ?? []), ...(cs.companionModifiers ?? [])] }, battlefield);
        // 0.8.351 (V-TABLE-B): a hero seated away on another floor has its creatures with it.
        if (cs.away != null) { combatants[comp.id].status.away = cs.away; combatants[comp.id].status.removed = true; }
      }
    }
  }
  // Rooms list their members; fill membership from combatants when a room
  // was declared without them.
  for (const room of battlefield.rooms) {
    for (const c of Object.values(combatants)) {
      if (c.roomId === room.id && !room.members.includes(c.id)) room.members.push(c.id);
    }
  }
  const objects: EncounterState['objects'] = {};
  for (const o of setup.objects ?? []) {
    assertId(o.id, 'object');
    objects[o.id] = structuredClone(o);
  }
  // Traps swing through the real attack pipeline (Session D): every armed
  // trap power gets a stationary attacker of kind 'object' under the
  // object's own id. It never joins initiative, never moves, never
  // occupies its square and is never a target (isTargetable, occupiedBy,
  // view(), oaTakersFor and the flanking test all skip objects); it acts
  // only when springTrap hands it its power.
  // A TURRET (trigger 'initiative') is the exception that takes turns: it
  // joins its room's garrison so the room's alert wakes it too. It is
  // still never counted when the room is checked for "cleared".
  for (const o of Object.values(objects)) {
    if (!o.trap?.power || combatants[o.id]) continue;
    const attacker = buildTrapAttacker(o);
    combatants[o.id] = attacker;
    if (!attacker.acts) continue;
    const room = attacker.roomId ? battlefield.rooms.find(r => r.id === attacker.roomId) ?? null : null;
    if (room && !room.members.includes(o.id)) room.members.push(o.id);
    // A turret wakes with its room. A fight that STARTS awake (a resumed
    // delve, a table scenario with no rooms) puts it in the order at once.
    const garrison = room
      ? room.members.map(id => combatants[id]).filter(c => c && c.id !== o.id && c.side === 'enemy')
      : [];
    if (!room || garrison.some(c => c.status.alerted)) {
      attacker.status.alerted = true;
      // A fight already under way has been walked into: the machine is
      // in plain sight (the same rule alertCombatants applies to a room).
      attacker.status.seenBy.push('party');
    }
  }
  // pass69 (object targets): every OTHER object that declares hit points — a Ward-stone,
  // a barricade, any homebrew object with an `hp` — becomes a destructible combatant of
  // kind 'object' so an attack can reach it and damage can stick to it. Objects with no
  // hit points (a door, a lever, a plate, the secret-door spot) are scenery and get no
  // row, exactly as before. A trap object already has its attacker from the loop above
  // and is left alone.
  for (const o of Object.values(objects)) {
    if (combatants[o.id] || o.hp == null) continue;
    combatants[o.id] = buildObjectCombatant(o);
  }
  // Pending conditions from setup (PCs carrying save-ends effects in).
  const state: EncounterState = {
    version: 0,
    schema: ENGINE_SCHEMA,
    seed: setup.seed >>> 0,
    rngLog: [],
    phase: 'setup',
    round: 0,
    turnIndex: -1,
    order: [],
    initiative: {},
    explorationTicks: 0,
    combatants,
    objects,
    zones: [],
    conjurations: [],
    battlefield,
    pendingDecisions: [],
    suspended: null,
    history: {
      thisEncounter: { attacks: 0, damage: 0, roomsCleared: [], surgesSpent: 0, knockouts: 0, lastDamageRound: 0 },
      stalemateEscalations: 0,
    },
    options: { ...setup.options },
    lastSeq: 0,
    lastCmd: 0,
    outcome: null,
    idCounter: 0,
    delayed: [],
    milestones: 0,
    turnStage: null,
  };
  for (const cs of setup.combatants) {
    if (cs.kind !== 'monster' && cs.conditions?.length) {
      const c = combatants[cs.id];
      for (const cond of cs.conditions) {
        state.idCounter += 1;
        c.conditions.push({ id: `fx-${state.idCounter.toString(36)}`, kind: cond.kind, sourceId: null, duration: cond.duration, ...(cond.data ? { data: cond.data } : {}) });
      }
    }
  }
  return state;
}

// ── 0.8.331: the hand a basic attack is made with ─────────────────────────

/** 0.8.331: which hand a basic attack should use (`prefer`, the seat's pick — `AttackOptions.weapon`) and the
 *  features that change what the off hand can attack with (`Passives.features`, `OFF_HAND_WEAPON_FEATURE`). */
export interface BasicHandOpts { prefer?: 'main' | 'offHand'; features?: readonly string[] }

/** 0.8.331 (Two-Fisted Shooter, Crossbow Savant, Two-Blade Fighting Style, Two-Blade Warrior, Whirling Slayer): the
 *  feature flag a "you can treat the hand crossbow as an off-hand weapon" / "you can wield a one-handed weapon in your
 *  off hand as if it were an off-hand weapon" sentence leaves — `offHandWeapon:<weapon name>` or
 *  `offHandWeapon:one-handed`. */
export const OFF_HAND_WEAPON_FEATURE = 'offHandWeapon:';

/** 0.8.331: the weapon has the Off-Hand property, or a feature of its wielder treats it as having it. */
export function offHandCapable(w: WeaponInfo, features?: readonly string[]): boolean {
  if (w.offHand || w.properties?.some(p => /^off-?hand$/i.test(p.trim()))) return true;
  const name = `${w.name} ${w.enchantmentName ?? ''}`.toLowerCase();
  for (const f of features ?? []) {
    if (!f.startsWith(OFF_HAND_WEAPON_FEATURE)) continue;
    const what = f.slice(OFF_HAND_WEAPON_FEATURE.length).trim().toLowerCase();
    // 0.8.331 review (fix-grammar-1003 #7): the one-handed flag is the melee styles' ("two-weapon melee attacks" — Two-Blade
    // Fighting Style, Two-Blade Warrior): a hand crossbow is not made an off-hand weapon by it (Two-Fisted Shooter's is).
    if (what === 'one-handed' ? !w.twoHanded && !w.double && !isRangedWeapon(w) : !!what && name.includes(what)) return true;
  }
  return false;
}

/**
 * 0.8.331 (5q7iSrscb83CUyYVhOXR #6 — "it thinks my crossbow being in my off hand means i can't use it"): why
 * the weapon in the off hand cannot be attacked with — null when it can. The compendium's Off-Hand weapon property (PHB
 * p.217, RC p.270): "An off-hand weapon is light enough that you can hold it and attack effectively with it while
 * holding a weapon in your main hand." A weapon without it (a hand crossbow) is attacked with from the off hand only
 * when the main hand holds no weapon, or when a feature treats it as an off-hand weapon (Two-Fisted Shooter, Crossbow
 * Savant: "treat a hand crossbow as an off-hand weapon"). The refusal names the rule and the way out.
 */
export function offHandAttackRefusal(main: WeaponInfo | null | undefined, off: WeaponInfo | null | undefined, features?: readonly string[]): string | null {
  if (!off || off.shield) return 'nothing is held in the off hand to attack with';
  const mainHeld = !!main && !main.shield && !main.groups?.some(g => /^unarmed$/i.test(g));
  if (!mainHeld || offHandCapable(off, features)) return null;
  return `${off.name} is in your off hand without the Off-Hand property, so it can't be attacked with while ${main!.name} is in your main hand (PHB p.217: only an off-hand weapon can be attacked with effectively while the main hand holds a weapon) — stow ${main!.name}, or take a feat that treats it as an off-hand weapon (Two-Fisted Shooter for a hand crossbow)`;
}

/** 0.8.331 (5q7iSrscb83CUyYVhOXR #15 — "not sure how to designate which weapon i'm using (crossbow/dagger setup for
 *  RBAs)"): the hands that can make this basic attack now, each with its weapon — the main hand first. A ranged basic
 *  needs a ranged or thrown weapon in that hand; a melee basic a weapon that is not ranged-only; the off hand must be
 *  one that can be attacked with (`offHandAttackRefusal`). Two entries = the seat chooses (`AttackOptions.weapon`). */
export function basicAttackHands(c: { weapon?: WeaponInfo | null; offHand?: WeaponInfo | null; passives?: { features?: readonly string[] } }, kind: 'melee' | 'ranged'): Array<{ hand: 'main' | 'offHand'; weapon: WeaponInfo }> {
  const fits = (w: WeaponInfo | null | undefined): w is WeaponInfo => !!w && !w.shield
    && (kind === 'ranged' ? !!rangedBasicFromWeapon(w) : !(w.ranged && isRangedWeapon(w)));
  const out: Array<{ hand: 'main' | 'offHand'; weapon: WeaponInfo }> = [];
  if (fits(c.weapon)) out.push({ hand: 'main', weapon: c.weapon });
  if (fits(c.offHand) && !offHandAttackRefusal(c.weapon, c.offHand, c.passives?.features)) out.push({ hand: 'offHand', weapon: c.offHand });
  return out;
}
