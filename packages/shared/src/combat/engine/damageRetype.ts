/**
 * 0.8.348 (D-WEAPONS, item 11 — the 0.8.331 owed "no engine concept retypes a weapon's damage"): one reader for the
 * items that change the TYPE of the damage a weapon deals.
 *
 *   Lightning Weapon / Frost Weapon (PHB): "Power (At-Will • Lightning): Free Action. All damage dealt by this weapon is
 *     lightning damage. Another free action returns the damage to normal." — the item's own power card is the switch:
 *     the first use lays a labelled condition on the user (`ConditionData.retype`, shown on the table as "Lightning Weapon
 *     +1: damage is lightning"), the next use takes it off (`Effect damageRetype` with `toggle`).
 *   Crusader's Weapon (AV): "Half the damage dealt with this weapon is radiant damage." — a standing property, the
 *     feature flag `damageRetype:half:<type>:<item>`: the packet is split, half (rounded down) of each part of it radiant.
 *
 * The packet is retyped where the attack hands its damage to the intake (`retypePacket`, attack.ts), so resistance,
 * immunity and vulnerability meet the new type; the amount never changes. "Dealt by this weapon" is read as the
 * attack made with the weapon whose base or enchantment is the item (the `weaponName` reading every "with this weapon"
 * line uses).
 *
 * 0.8.351 (O-WEAPONS): the retype has a SCOPE (`RetypeScope`, read by combat/weaponItemLines.ts): the elemental ki focuses
 * ("Trigger: You make a melee attack using this ki focus. Effect: The attack deals fire damage instead of any other damage
 * type") are the item's melee attacks only, switched like the weapons (an at-will free action the seat takes before the
 * attack — the drawer's damage-type switch is the same card); an encounter or daily retype (Orb of Psychic Conversion,
 * the elemental gauntlets' "Change the damage type dealt by that attack to cold", Holy Gauntlets' "your next divine
 * power") is the NEXT qualifying attack only: it is stamped with that attack as its use begins (`armNextRetypes`,
 * attack.ts) and spent when the next attack use begins.
 */
import type { Ctx } from './ctx.js';
import { addCondition, endCondition } from './effects.js';
import type { AttackKind, Combatant, Effect, PowerDef, RetypeScope, WeaponInfo } from '../types.js';
import type { DamageComponent } from '../../rules/damageIntake.js';
import { SPLIT_AFTER_DOT_BANG_QUERY_CAP } from '../../rules/lookbehindFree.js';

export const DAMAGE_RETYPE_FEATURE = 'damageRetype:';

const DAMAGE_TYPES = /^(acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder)$/i;

/** "All damage dealt by this weapon is lightning damage" → the toggle's type; null otherwise. */
export function retypeToggleType(sentence: string): string | null {
  const m = /^all (?:the )?damage (?:dealt|you deal) (?:by|with) this weapon is (\w+) damage\.?$/i.exec(sentence.trim());
  return m && DAMAGE_TYPES.test(m[1]) ? m[1].toLowerCase() : null;
}

/** "Another free action returns the damage to normal" — the toggle's second half (read, nothing more to do). */
export function isRetypeReturnSentence(sentence: string): boolean {
  return /^another free action returns (?:the|its) damage to normal\.?$/i.test(sentence.trim());
}

/** "Half the damage dealt with this weapon is radiant damage" → the property's flag for the item; null otherwise. */
export function retypeHalfFlag(sentence: string, itemName: string): string | null {
  const m = /^half (?:of )?the damage (?:dealt|you deal) (?:by|with) this weapon is (\w+) damage\.?$/i.exec(sentence.trim());
  return m && DAMAGE_TYPES.test(m[1]) ? `${DAMAGE_RETYPE_FEATURE}half:${m[1].toLowerCase()}:${itemName}` : null;
}

function names(weapon: WeaponInfo | null | undefined, item: string): boolean {
  if (!weapon) return false;
  const want = item.trim().toLowerCase();
  return weapon.name.trim().toLowerCase() === want || (weapon.enchantmentName ?? '').trim().toLowerCase() === want;
}

/** 0.8.351: the facts of the attack a retype's scope is judged against. */
export interface RetypeAttack { kind?: AttackKind | null; keywords?: readonly string[]; implement?: boolean; attackId?: string | null; /** 0.8.353 (O-GEAR2): the defense the attack targets (read when a retype is stamped). */ vs?: string | null }

type RetypeData = NonNullable<NonNullable<Combatant['conditions'][number]['data']>['retype']>;

/** Does a switched-on retype reach this attack? `stamped` = a "next attack" retype must already be stamped with it. */
function retypeReaches(r: RetypeData, weapon: WeaponInfo | null | undefined, attack: RetypeAttack | undefined, stamped: boolean): boolean {
  if (!r.anyItem && !names(weapon, r.item)) return false;
  if (r.kinds?.length && !(attack?.kind && r.kinds.includes(attack.kind))) return false;
  if (r.keywords?.length && !r.keywords.some(k => (attack?.keywords ?? []).some(x => x.toLowerCase() === k))) return false;
  if (r.implement && !attack?.implement) return false;
  // 0.8.353 (O-GEAR2 — Ghost Mask Ki Focus): "an attack that targets AC" — judged when the retype is stamped.
  if (r.vs && !stamped && attack?.vs !== r.vs) return false;
  if (r.next && stamped) return !!attack?.attackId && r.attackId === attack.attackId;
  return true;
}

/** The packet as the weapon's retype makes it: every part of the type `to` (a switched-on toggle), or half of every part
 *  (a standing "half the damage is …"). Unchanged — the same types and components — when nothing applies. */
export function retypePacket(actor: Combatant, weapon: WeaponInfo | null | undefined, amount: number, types: string[], components: DamageComponent[] | undefined, attack?: RetypeAttack): { types: string[]; components: DamageComponent[] | undefined } {
  const toggled = actor.conditions.find(c => c.data?.retype && retypeReaches(c.data.retype, weapon, attack, true))?.data?.retype;
  if (toggled) {
    const to = [toggled.to, ...(toggled.also ?? [])];
    return { types: to, components: components?.length ? [{ amount: components.reduce((s, c) => s + c.amount, 0), types: to }] : undefined };
  }
  if (!weapon) return { types, components };
  const half = (actor.passives.features ?? []).map(f => (f.startsWith(DAMAGE_RETYPE_FEATURE) ? f.slice(DAMAGE_RETYPE_FEATURE.length).split(':') : null))
    .find(p => p && p[0] === 'half' && names(weapon, p.slice(2).join(':')));
  if (!half) return { types, components };
  const to = half[1];
  const parts: DamageComponent[] = components?.length ? components : [{ amount, types: [...types] }];
  const out: DamageComponent[] = [];
  for (const p of parts) {
    const h = Math.floor(p.amount / 2);
    if (p.amount - h > 0) out.push({ amount: p.amount - h, types: [...p.types] });
    if (h > 0) out.push({ amount: h, types: [to] });
  }
  const union = [...types];
  if (out.some(p => p.types.includes(to)) && !union.includes(to)) union.push(to);
  return { types: union, components: out.length ? out : components };
}

/** The `damageRetype` effect: lay the switch's condition on the user, or take it off again (`toggle`). */
export function applyDamageRetype(ctx: Ctx, actor: Combatant, e: Extract<Effect, { kind: 'damageRetype' }>, label: string): void {
  const on = actor.conditions.find(c => c.data?.retype && c.data.retype.item.toLowerCase() === e.item.toLowerCase());
  if (on && e.toggle) {
    endCondition(ctx, actor, on.id, 'effect');
    ctx.note(`${label}: ${e.item}'s damage returns to normal`, 'info');
    return;
  }
  // A "next attack" retype used again before it was spent is the same one (one use, one attack).
  if (on) return;
  const scope: RetypeScope = e.scope ?? {};
  if (!e.scope) {
    // The 0.8.348 condition, word for word (replays of those records are unchanged).
    addCondition(ctx, actor, 'custom', 'encounter', { sourceId: actor.id, sourceLabel: `${e.item}: damage is ${e.to}`, data: { retype: { item: e.item, to: e.to }, label: `${e.item}: damage is ${e.to}` } });
    ctx.note(`${label}: all damage dealt by ${e.item} is ${e.to} damage`, 'info');
    return;
  }
  const typeWords = [e.to, ...(scope.also ?? [])].join(' and ');
  const what = scopeWords(scope);
  const text = scope.next ? `${e.item}: the next ${what || 'attack '}deals ${typeWords} damage` : `${e.item}: ${what ? `${what}damage` : 'damage'} is ${typeWords}`;
  addCondition(ctx, actor, 'custom', scope.clock === 'turn' ? 'thisTurn' : scope.clock === 'nextTurn' ? 'eont' : 'encounter', { sourceId: actor.id, sourceLabel: text, data: { retype: { item: e.item, to: e.to, ...scope }, label: text } });
  ctx.note(`${label}: ${scope.next ? `the next ${what || 'attack '}deals ${typeWords} damage` : `${what ? `${what}damage` : `all damage dealt by ${e.item}`} is ${typeWords} damage`}`, 'info');
}

function scopeWords(s: RetypeScope): string {
  const kinds = s.kinds?.length ? `${s.kinds.join(' and ')} ` : '';
  const kw = s.keywords?.length ? `${s.keywords.join(' or ')} ` : '';
  const what = s.implement ? 'implement power ' : kw ? 'power ' : kinds ? 'attack ' : '';
  return `${kw}${kinds}${what}`;
}

/**
 * 0.8.351 (O-WEAPONS): the attack use that begins now (attack.ts, beside `usedPower`). A "next attack" retype that already
 * covered an earlier attack is spent; one not yet stamped is stamped with this attack when it reaches it, so every target
 * of "that attack" — and its miss — is retyped, and the attack after it is not.
 */
export function armNextRetypes(ctx: Ctx, actor: Combatant, power: PowerDef, attackId: string | null, weapon: WeaponInfo | null | undefined, kind: AttackKind | null | undefined): void {
  if (!attackId) return;
  for (const c of [...actor.conditions]) {
    const r = c.data?.retype;
    if (!r?.next) continue;
    if (r.attackId && r.attackId !== attackId) { endCondition(ctx, actor, c.id, 'effect'); continue; }
    if (!r.attackId && retypeReaches(r, weapon, { kind, keywords: power.keywords, implement: isImplementPower(power), attackId, vs: power.attack?.vs ?? null }, false)) r.attackId = attackId;
  }
}

/** An implement power (the attack flag, or the Implement keyword without the Weapon keyword). */
export function isImplementPower(power: PowerDef): boolean {
  return !!power.attack?.implement || (power.keywords.some(k => k.toLowerCase() === 'implement') && !power.keywords.some(k => k.toLowerCase() === 'weapon'));
}

/**
 * The item power's toggle, lifted out of its Effect line before the grammar ("All damage dealt by this weapon is lightning
 * damage. Another free action returns the damage to normal."): the line without those sentences and the effect to add.
 * Null when the line is not exactly that (anything else stays the grammar's, and is reported as before).
 */
export function liftRetypeToggle<T extends { effectLine?: string | null }>(p: T, ownItem: string | null | undefined): { input: T; effect: Extract<Effect, { kind: 'damageRetype' }> } | null {
  if (!ownItem || !p.effectLine) return null;
  const sentences = p.effectLine.split(SPLIT_AFTER_DOT_BANG_QUERY_CAP).map(s => s.trim()).filter(Boolean);
  const at = sentences.findIndex(s => retypeToggleType(s));
  if (at < 0) return null;
  const to = retypeToggleType(sentences[at])!;
  const rest = sentences.filter((s, i) => i !== at && !isRetypeReturnSentence(s));
  return { input: { ...p, effectLine: rest.join(' ') || null }, effect: { kind: 'damageRetype', to, item: ownItem, toggle: true } };
}
