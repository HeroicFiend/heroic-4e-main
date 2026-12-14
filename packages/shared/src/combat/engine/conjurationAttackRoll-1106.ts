/**
 * 0.8.353 (lane O-CONJ-D — owed from O-CONJ-A/-B: "the roll uses only the printed bonus plus CA and cover (no attacker-side
 * power bonuses, concealment, crit riders); no damage preview"): an attack on a conjuration (`AttackConjuration`) is rolled
 * the way an attack on a creature is.
 *
 * The roll is judged against a STAND-IN: the owner standing in the conjuration's square (one square, on the ground) with
 * none of the owner's own conditions, hiding or modifiers — the fragment is not invisible because the psion is — and an id
 * of its own (an attack on the fragment is not an attack on the psion: a mark, a "+2 against the target" bonus or a curse
 * on the psion does not reach it). Against that stand-in the regular attack math (`attackMathAgainst`, attack.ts
 * `computeAttack`) gives the attacker's typed bonuses and attack-bonus conditions, cover (the square's cover, terrain,
 * creatures in a ranged attack's way, Knights-style conjuration cover), concealment (zones, obscurement, the attacker
 * blinded), the marked penalty and zone penalties. Combat advantage: flanking a conjuration gives nothing (it is not a
 * creature); the attacker's own sources count; and when the conjuration "uses your defenses", the owner's conditions that
 * grant it (dazed, blinded, stunned …) count as O-CONJ-B judged them.
 *
 * The defense stays the S7 one (its own printed defenses, or its owner's as they stand, plus "+4 to all defenses"). A hit
 * rolls the card's damage as a hit on a creature does (`hitDamageAgainst`: the damage line, extras, the attacker's damage
 * bonuses); a critical hit (the attacker's crit range — high-crit weapons, "crit on 19-20" feats) maximizes it and adds
 * the weapon's or implement's crit dice; a "Miss: Half damage" card deals half on a miss. The conjuration's resistance,
 * threshold and hit points then apply as before (S7 / O-CONJ-B).
 */
import type { Cell, Combatant, Conjuration, DefenseKey, PerTargetPreview, PowerDef, RollTerm } from '../types.js';
import type { Ctx } from './ctx.js';
import { parseKey } from '../geometry.js';
import { combatAdvantage, defenseWithTerms } from '../modifiers.js';
import { targetDefenseConditionTerms } from '../conditions.js';
import { attackMathAgainst, critRangeAgainst, hitDamageAgainst, type AttackMath } from './attack.js';
import { conjurationDamageAfterResist, conjurationDefenseBonus, conjurationDestroyed } from './conjurationBehaviours.js';
import { endConjuration, applyEffects, endZone } from './effects.js';
import { companionZonesLoseSquare, hitDamageTypes, landWallSquareBlow, wallMeleeHitApplies, wallSquareFor, wallSquareHp, wallVulnerableExtra } from './wallSquares1106.js';

/** The creature the roll is judged against (see the module note). */
export function conjurationStandIn(ctx: Ctx, cj: Conjuration, attacker: Combatant, at?: string | null): Combatant {
  const base = ctx.maybe(cj.ownerId) ?? attacker;
  // 0.8.353 (T-WALLS2): a per-square wall is attacked at the square the blow is aimed at.
  const cell = at ? parseKey(at) : cj.cells.length ? parseKey(cj.cells[0]) : { x: base.pos.x, y: base.pos.y };
  return {
    ...base,
    id: `conjuration:${cj.id}`, name: cj.label,
    pos: { ...base.pos, x: cell.x, y: cell.y, elev: 0 }, sizeCells: 1, altitude: 0,
    conditions: [], modifiers: [],
    status: { ...base.status, hidden: false },
    marks: { ...base.marks, markedBy: null },
  } as Combatant;
}

/** Combat advantage from the OWNER's state when the conjuration uses its defenses (O-CONJ-B's rule), flanking left out. */
function ownerAdvantage(ctx: Ctx, attacker: Combatant, cj: Conjuration, power: PowerDef): string | null {
  const owner = ctx.maybe(cj.ownerId);
  if (!owner || cj.attackable?.defenses !== 'owner' || !cj.cells.length) return null;
  const cell = parseKey(cj.cells[0]);
  const ghost = { ...owner, pos: { ...owner.pos, x: cell.x, y: cell.y, elev: 0 }, sizeCells: 1, altitude: 0 } as Combatant;
  const kind = power.attack?.kind ?? (power.area.kind === 'melee' ? 'melee' : 'ranged');
  const ca = combatAdvantage({ state: ctx.s, terrain: ctx.terrain(), attacker, target: ghost, power, attackKind: kind, weapon: attacker.weapon ?? null, charging: false, isOpportunityAttack: false });
  const reasons = ca.reasons.filter(r => !/^flanking\b/i.test(r) && !/^Distant Advantage\b/.test(r));
  return ca.ca && reasons.length ? reasons[0] : null;
}

const isCaTerm = (t: RollTerm): boolean => /^combat advantage\b/i.test(t.label);

export interface ConjurationAttackMath {
  standIn: Combatant;
  math: AttackMath;
  /** The roll's terms (the card's bonus first) and their sum — the d20 is added to it. */
  terms: RollTerm[];
  total: number;
  ca: boolean;
  caReasons: string[];
  vs: DefenseKey;
  defense: number;
  critRange: number;
}

/** The roll against `cj` with `power` (no dice rolled). */
export function conjurationAttackMath(ctx: Ctx, attacker: Combatant, cj: Conjuration, power: PowerDef, at?: string | null): ConjurationAttackMath {
  const standIn = conjurationStandIn(ctx, cj, attacker, at);
  const math = attackMathAgainst(ctx, attacker, standIn, power);
  const terms = math.terms.filter(t => !isCaTerm(t));
  // The attacker's own reasons (not flanking: a conjuration is not flanked), then the owner's state.
  const own = math.ca ? math.caReasons.filter(r => !/^flanking\b/i.test(r) && !/^Distant Advantage\b/.test(r)) : [];
  const owners = ownerAdvantage(ctx, attacker, cj, power);
  const caReasons = own.length ? own : owners ? [owners] : [];
  if (caReasons.length) terms.push({ label: `combat advantage (${caReasons[0]})`, value: 2, type: 'situational' });
  const total = terms.reduce((n, t) => n + t.value, 0);
  const vs: DefenseKey = power.attack?.vs ?? 'ac';
  return { standIn, math, terms, total, ca: caReasons.length > 0, caReasons, vs, defense: conjurationDefense(ctx, attacker, cj, power), critRange: critRangeAgainst(attacker, standIn, power, math) };
}

/** S7's defense: its own printed defenses, or its owner's as they stand now (conditions and bonuses), plus its bonus. */
export function conjurationDefense(ctx: Ctx, attacker: Combatant, cj: Conjuration, power: PowerDef): number {
  const vs: DefenseKey = power.attack?.vs ?? 'ac';
  const at = cj.attackable;
  if (!at) return 10;
  const owner = ctx.maybe(cj.ownerId);
  const base = at.defenses === 'owner'
    ? (owner ? defenseWithTerms(owner, vs, targetDefenseConditionTerms(owner, power.attack?.kind ?? 'melee', true), { attackerId: attacker.id }).value : 10)
    : at.defenses[vs] ?? 10;
  return base + conjurationDefenseBonus(at);
}

/** What a blow does to it: "any damage" (a threshold of 1), "N or more in one attack", or N hit points left. */
export function conjurationToughnessWords(cj: Conjuration, square?: string | null): string {
  const at = cj.attackable;
  if (!at) return '';
  const resist = at.resistAll ? ` (resist ${at.resistAll} to all damage)` : '';
  const vuln = at.vulnerable?.length ? ` (vulnerable ${at.vulnerable.map(v => `${v.amount} ${v.type}`).join(', ')})` : '';
  // 0.8.353 (T-WALLS2): a per-square wall — the square the blow lands on.
  if (at.perSquare) { const left = square ? wallSquareHp(at, square) : (at.hp ?? 0); return `${square ? `square ${square}: ` : 'each square: '}${left} hit point${left === 1 ? '' : 's'} left${resist}${vuln}`; }
  if (at.threshold != null && at.hp == null) return at.threshold <= 1 ? `any damage ends it${resist}` : `${at.threshold} or more damage in one attack ends it${resist}`;
  return `${at.hp ?? 0} hit point${(at.hp ?? 0) === 1 ? '' : 's'} left${resist}`;
}

/** The hit's damage range for the preview: the card's dice (weapon dice by the weapon in hand), its ability and flat
 *  numbers, and the attacker's flat damage bonuses that hold now. "about": riders and dice bonuses are not counted. */
export function conjurationDamageRange(attacker: Combatant, power: PowerDef, math: AttackMath): { min: number; max: number } | null {
  const dmg = power.hit.find((e): e is Extract<PowerDef['hit'][number], { kind: 'damage' }> => e.kind === 'damage' && (e.who == null || e.who === 'target'));
  if (!dmg) return null;
  const d = dmg.damage;
  let min = 0;
  let max = 0;
  const dice = (expr: string, times = 1): void => {
    for (const part of expr.split('+')) {
      const m = /^\s*(\d*)d(\d+)\s*$/i.exec(part);
      if (m) { const n = parseInt(m[1] || '1', 10) * times; min += n; max += n * parseInt(m[2], 10); }
      else { const n = (parseInt(part, 10) || 0) * times; min += n; max += n; }
    }
  };
  if (d.dice) dice(d.dice);
  if (d.weaponDice) dice(math.evalCtx.weapon?.dieExpr ?? attacker.unarmedDie ?? '1d8', d.weaponDice);
  const ab = d.ability ?? d.plusAbility;
  if (ab) { const v = Math.floor(((attacker.abilities as Record<string, number>)[ab] ?? 10) / 2) - 5; min += v; max += v; }
  if (d.flat) { min += d.flat; max += d.flat; }
  return { min: Math.max(0, min), max: Math.max(0, max) };
}

/** The Targets panel's preview for a conjuration target (the legality answer's `perTarget`). */
export function conjurationAttackPreview(ctx: Ctx, attacker: Combatant, cj: Conjuration, power: PowerDef, cell?: Cell | null): PerTargetPreview {
  const square = wallSquareFor(cj, attacker, cell);
  const m = conjurationAttackMath(ctx, attacker, cj, power, square);
  const range = conjurationDamageRange(attacker, power, m.math);
  const tough = conjurationToughnessWords(cj, square);
  const dmg = range ? `your hit: about ${range.min === range.max ? range.min : `${range.min}–${range.max}`} damage` : 'your hit deals no damage';
  return {
    targetId: cj.id, attackBonus: m.total, terms: m.terms, conditionals: m.math.conditionals, vs: m.vs,
    cover: m.math.cover, concealment: m.math.concealment, ca: m.ca, caReasons: m.caReasons,
    defenseValue: m.defense, hitOn: Math.max(2, Math.min(20, m.defense - m.total)),
    conjurationNote: [tough, dmg].filter(Boolean).join(' · '),
  };
}

/** The roll and its consequence (commands.ts `AttackConjuration`, after the action and the card are spent). */
export function resolveConjurationAttack(ctx: Ctx, c: Combatant, cj: Conjuration, power: PowerDef, cell?: Cell | null): void {
  // 0.8.353 (T-WALLS2): a per-square wall takes the blow on one square (engine/wallSquares1106.ts).
  const square = wallSquareFor(cj, c, cell);
  const cellsBefore = [...cj.cells];
  const m = conjurationAttackMath(ctx, c, cj, power, square);
  const natural = ctx.die(20);
  const total = natural + m.total;
  const attackId = ctx.nextId('atk');
  ctx.emit({ type: 'RollMade', kind: 'd20', combatantId: c.id, expr: `1d20${m.total >= 0 ? '+' : ''}${m.total}`, breakdown: [{ label: 'd20', value: natural, type: 'dice' }, ...m.terms], natural, value: total, attackId, label: `${power.name} vs ${cj.label}`, dice: [natural] });
  // RC: a natural 1 misses, a natural 20 hits; a critical hit is a roll in the crit range that would hit anyway.
  const meets = total >= m.defense;
  const hit = natural !== 1 && (natural === 20 || meets);
  const crit = hit && meets && natural >= m.critRange;
  let amount: number;
  if (hit) {
    if (crit) ctx.note(`${c.name} scores a critical hit on ${cj.label}`, 'good');
    amount = hitDamageAgainst(ctx, c, m.standIn, power, m.math, crit, attackId).amount;
  } else {
    const half = power.hit.find((e): e is Extract<PowerDef['hit'][number], { kind: 'damage' }> => e.kind === 'damage' && (e.who == null || e.who === 'target'))?.damage.halfOnMiss;
    if (!half) { ctx.note(`${c.name} misses ${cj.label}`, 'info'); return; }
    amount = Math.floor(hitDamageAgainst(ctx, c, m.standIn, power, m.math, false, attackId).amount / 2);
    ctx.note(`${c.name} misses ${cj.label} — half damage (${amount})`, 'info');
  }
  // 0.8.351 (O-CONJ-B — a keybearer's "resist 20 to all damage").
  amount = conjurationDamageAfterResist(cj.attackable, amount);
  // 0.8.353 (T-WALLS2 — Wall of Webs, "vulnerable 5 fire").
  { const v = wallVulnerableExtra(cj.attackable, hitDamageTypes(power)); if (v.extra > 0 && amount > 0) { amount += v.extra; ctx.note(`${cj.label} is vulnerable to ${v.type}: +${v.extra} damage`, 'info'); } }
  // 0.8.353 (T-WALLS2 — "Any creature adjacent to the wall that hits it with a melee attack is immobilized (save ends)").
  if (wallMeleeHitApplies(cj, c, power, hit, cellsBefore)) {
    const owner = ctx.maybe(cj.ownerId);
    ctx.note(`${c.name} is caught in ${cj.label}`, 'warn');
    applyEffects(ctx, cj.attackable!.onMeleeHit!, { actorId: owner?.id ?? c.id, targetId: c.id, label: cj.label, where: 'effect' });
  }
  if (square) {
    const blow = landWallSquareBlow(ctx, cj, square, amount);
    // A solid wall's sight half loses the square with it.
    if (blow.squareDestroyed) companionZonesLoseSquare(ctx, cj, square, z => endZone(ctx, z, 'destroyed'));
    ctx.emit({ type: 'ConjurationDamaged', conjurationId: cj.id, amount, hpAfter: blow.hpAfter, destroyed: blow.wallGone, cell: square, squareDestroyed: blow.squareDestroyed });
    if (blow.wallGone) { endConjuration(ctx, cj, 'destroyed'); conjurationDestroyed(ctx, cj); }
    return;
  }
  // S7: a THRESHOLD conjuration ends when one attack deals that much ("10 + one-half your level or higher" — the spirit
  // companion; "any damage" — an illusory duplicate) and shrugs off less; a pool takes the damage.
  const at = cj.attackable!;
  let destroyed: boolean;
  if (at.threshold != null && at.hp == null) {
    destroyed = amount >= at.threshold;
    ctx.emit({ type: 'ConjurationDamaged', conjurationId: cj.id, amount, hpAfter: destroyed ? 0 : at.threshold, destroyed });
  } else {
    at.hp = Math.max(0, (at.hp ?? 0) - amount);
    destroyed = at.hp <= 0 || (at.threshold != null && amount >= at.threshold);
    ctx.emit({ type: 'ConjurationDamaged', conjurationId: cj.id, amount, hpAfter: at.hp, destroyed });
  }
  if (destroyed) { endConjuration(ctx, cj, 'destroyed'); conjurationDestroyed(ctx, cj); }
}
