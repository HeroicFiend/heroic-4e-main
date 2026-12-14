/**
 * 0.8.365 (lane Z2 — "the zone sentences the table reads but cannot apply yet"): the sentence kinds lane Z said by hand as
 * gaps of the tables ("— not applied by the table (…)"), now read into what the zone does, for both tables (the delve's
 * compiler and the by-hand table read `parseZoneText`, which asks `liftZoneSentences1206`, which asks this first):
 *
 *   - attacks AGAINST creatures in the zone, and what attackers anywhere gain from the zone (`ZoneEffects.grants`): "You and
 *     your allies gain a +2 power bonus to damage rolls against enemies in the zone", "Whenever you hit a creature that is
 *     within the zone, that attack deals 1d6 extra radiant damage", "your allies can score critical hits against enemies
 *     within the zone on a natural attack roll of 19-20", "Your allies have concealment against enemies that are within the
 *     zone", "Area attacks and ranged attacks against creatures within the zone take a -4 penalty";
 *   - a bonus that holds against some attacks only — read as the clause reader's scoped bonus (`against`), a scoped resistance
 *     (`vsKinds`), insubstantial against some attacks (`halvesVs`), combat advantage granted to some attacks (`grantCAvs`),
 *     cover through the zone (`coverThrough`);
 *   - a rule for some creatures only (`only` on a table of its own): undead, shadow, elemental, aberrant, bloodied, marked by
 *     you, dazed, vulnerable to radiant;
 *   - a saving throw the zone grants (`save` with the kinds it names);
 *   - movement at the zone's edge (`noEnter`, `noLeave`, `noLeaveAny`, `noTeleportIn`, `noForcedIn`, `stopOnEnter`,
 *     `enterCost`, `leaveCost`, `closerCost`, `noCharge`, `ignoreTerrain`, `onEndMove`, `leaveSquareSave`);
 *   - a creature losing a defence inside (no shift / teleport, no concealment, phasing or insubstantial suppressed),
 *     darkvision inside;
 *   - singles that fall out of these (a larger healing surge value, extra damage dice from inside, the zone ending when its
 *     owner stands in it, the squares next to the zone).
 *
 * No power names: every rule is a kind of sentence. Lookbehind-free (Safari 16.0–16.3).
 */
import type { AttackKind, ConditionKind, DefenseKey, Effect, Modifier, ZoneEffects, ZoneFilter, ZoneGrant, ZoneOnly } from './types.js';
import { readOwnerLeave1206, readZoneEvent1206, type ZoneEventRead1206 } from './zoneEvents1206.js';

export interface ZoneGapRead {
  /** Fields merged into the zone's own table (a side of its own when its filter clashes). */
  fx?: ZoneEffects;
  /** More of them (a sentence of two clauses). */
  fxs?: ZoneEffects[];
  /** A sentence put into the clause reader's words, read into a table of its own that holds only for `only`. */
  scoped?: { text: string; only?: ZoneOnly; exceptOwner?: true; oncePerTurn?: true; vulnIncrease?: true };
  /** Words for the clause reader (the zone's own table). */
  rest?: string;
  /** "The bonus applies to melee attacks and ranged attacks" — the attack kinds the zone's earlier bonuses hold for. */
  scopeAttack?: AttackKind[];
  /** A sentence that needs a person after all (a choice), with its reason. */
  note?: string;
  /** 0.8.365 (lane Z3): an event the engine raises, and what the zone does then (zoneEvents1206.ts). */
  event?: ZoneEventRead1206;
  /** 0.8.365 (lane Z3): "When you leave the zone, you …" — the owner's own leaving, in the clause reader's words. */
  leaveTail?: string;
}

const strip = (s: string): string => s.replace(/[.\s]+$/, '');
const cap = (s: string): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;

/** Who a subject names, relative to the zone's owner. */
function whoOf(subject: string): ZoneFilter {
  const s = subject.toLowerCase();
  if (/\byou (?:and|or) (?:your |each |any |an |one )?all(?:y|ies)\b/.test(s)) return 'allyOrSelf';
  if (/\ball(?:y|ies)\b/.test(s)) return 'ally';
  if (/\benem(?:y|ies)\b/.test(s)) return 'enemy';
  if (/^you\b|\byou gain\b/.test(s)) return 'self';
  return 'creature';
}

const ATTACK_KINDS: Record<string, AttackKind> = { melee: 'melee', ranged: 'ranged', close: 'close', area: 'area' };
function attackKindsIn(s: string): AttackKind[] {
  const out: AttackKind[] = [];
  for (const m of s.toLowerCase().matchAll(/\b(melee|ranged|close|area)\b/g)) if (!out.includes(ATTACK_KINDS[m[1]])) out.push(ATTACK_KINDS[m[1]]);
  return out;
}

const mod = (applies: Modifier['applies'], value: number, extra: Partial<Modifier> = {}): Effect =>
  ({ kind: 'modifier', modifier: { source: 'zone', applies, type: 'power', value, predicate: { kind: 'always' }, ...extra }, duration: 'encounter' } as Effect);

/** The roll bonuses a sentence prints: "+2 power bonus to damage rolls", "a +1 bonus to attack rolls and a +4 bonus to
 *  damage rolls", "1d6 extra radiant damage", "extra damage equal to 4", "10 extra psychic damage", "combat advantage",
 *  "ignore cover, superior cover, concealment, and total concealment", "score critical hits … 19-20". */
function rollMods(s0: string): Effect[] {
  const s = s0.replace(/\s+/g, ' ');
  const out: Effect[] = [];
  for (const m of s.matchAll(/(?:^|\s)([+-]\d+)\s+(?:(power|item|feat|untyped|morale|insight)\s+)?(?:bonus|penalty)\s+to\s+(attack rolls(?:\s+and\s+damage rolls)?|damage rolls)/gi)) {
    const v = parseInt(m[1], 10);
    const type = (m[2]?.toLowerCase() ?? (/penalty/i.test(m[0]) ? 'untyped' : 'untyped')) as Modifier['type'];
    if (/attack/i.test(m[3])) out.push(mod('attack', v, { type }));
    if (/damage/i.test(m[3])) out.push(mod('damage', v, { type }));
  }
  for (const m of s.matchAll(/\b(\d+d\d+)\s+extra\s+(?:([a-z]+)\s+)?damage\b/gi)) {
    const t = m[2] && m[2].toLowerCase() !== 'extra' ? [m[2].toLowerCase()] : undefined;
    out.push(mod('damage', 0, { type: 'untyped', dice: m[1].toLowerCase(), ...(t ? { damageType: t } : {}) }));
  }
  for (const m of s.matchAll(/\b(\d+)\s+extra\s+([a-z]+\s+)?damage\b/gi)) {
    const t = m[2]?.trim().toLowerCase();
    out.push(mod('damage', parseInt(m[1], 10), { type: 'untyped', ...(t ? { damageType: [t] } : {}) }));
  }
  {
    const m = /\bextra damage equal to (\d+)\b/i.exec(s);
    if (m) out.push(mod('damage', parseInt(m[1], 10), { type: 'untyped' }));
  }
  if (/\bgain combat advantage\b/i.test(s)) out.push(mod('combatAdvantage', 1, { type: 'untyped' }));
  if (/\bignore cover\b/i.test(s)) out.push(mod('ignoreCover', /\bsuperior cover\b/i.test(s) ? 2 : 1, { type: 'untyped' }));
  if (/\bignore (?:cover, (?:superior cover, )?)?concealment\b/i.test(s)) out.push(mod('ignoreConcealment', /\btotal concealment\b/i.test(s) ? 2 : 1, { type: 'untyped' }));
  {
    const m = /\bcritical hits?\b[^.]*\b(?:roll|rolls) of (\d+)\s*[-–]\s*20\b/i.exec(s);
    if (m) out.push(mod('critRange', parseInt(m[1], 10), { type: 'untyped' }));
  }
  if (/\blose all immunities and resistances\b/i.test(s)) out.push(mod('ignoreResist', 1, { type: 'untyped' }));
  return out;
}

const grant = (g: ZoneGrant): ZoneGapRead => ({ fx: { grants: [g] } });

/** The subject at the head of a sentence ("You and your allies", "Any ally", "your allies"). */
const SUBJECT = String.raw`(you and (?:your|each|any) all(?:y|ies)|you|your allies|allies|any ally|each ally)`;

const CONDITION_WORDS: Record<string, ConditionKind> = {
  dazed: 'dazed', dominated: 'dominated', dominating: 'dominated', stunned: 'stunned', stunning: 'stunned', slowed: 'slowed',
  immobilized: 'immobilized', weakened: 'weakened', blinded: 'blinded', restrained: 'restrained',
};
function conditionsIn(s: string): ConditionKind[] {
  const out: ConditionKind[] = [];
  for (const m of s.toLowerCase().matchAll(/\b(dazed|dominated|dominating|stunned|stunning|slowed|immobilized|weakened|blinded|restrained)\b/g)) if (!out.includes(CONDITION_WORDS[m[1]])) out.push(CONDITION_WORDS[m[1]]);
  return out;
}

/** Creature words a scope names ("undead", "the shadow origin or the undead keyword", "elemental", "aberrant"). */
function creatureTypesIn(s: string): string[] {
  const out: string[] = [];
  for (const m of s.toLowerCase().matchAll(/\b(undead|shadow|elemental|aberrant|fey|immortal|natural|construct|demon|devil|dragon|beast|animate)\b/g)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

type Kind = (s: string) => ZoneGapRead | null;

const KINDS: Kind[] = [
  // ── Attacks against creatures in the zone (grants to attackers anywhere) ──────────────────────────────────────────
  // "Area attacks and ranged attacks against creatures within the zone take a -4 penalty to the attack rolls against them".
  (s) => {
    const m = /^((?:(?:melee|ranged|close|area)(?: attacks)?(?:,| and| or)?\s*)+)against creatures (?:with)?in the zone take an? -?(\d+) penalty to (?:the )?attack rolls\b/i.exec(s);
    if (!m) return null;
    return grant({ by: 'creature', targetIn: true, targetOf: 'creature', effects: [mod('attack', -parseInt(m[2], 10), { type: 'untyped', predicate: { kind: 'attackType', any: attackKindsIn(m[1]) } })] });
  },
  // "Your allies have concealment against enemies that are within the zone" — an enemy inside attacking the owner's allies.
  (s) => {
    const m = new RegExp(String.raw`^${SUBJECT} (?:have|gain) (?:partial )?concealment against (?:any |each )?enem(?:y|ies) (?:that (?:is|are) |who (?:is|are) )?(?:with)?in the zone$`, 'i').exec(strip(s));
    if (!m) return null;
    return grant({ by: 'enemy', selfIn: true, targetOf: whoOf(m[1]), effects: [mod('attack', -2, { source: 'concealment', type: 'untyped', predicate: { kind: 'attackType', any: ['melee', 'ranged'] } })] });
  },
  // "thunder and lightning attacks deal 1d10 extra damage against targets within the zone" — anyone's attacks of a keyword.
  (s) => {
    const m = /^((?:[a-z]+)(?:(?:,| and| or) [a-z]+)*) attacks deal (\d+d\d+|\d+) extra damage against (?:targets|creatures|enemies) (?:with)?in the zone$/i.exec(strip(s.replace(/^in addition,?\s*/i, '')));
    if (!m) return null;
    const kws = m[1].toLowerCase().split(/,\s*|\s+(?:and|or)\s+/).filter(Boolean);
    const e = rollMods(`${m[2]} extra damage`)[0];
    if (!e || e.kind !== 'modifier') return null;
    e.modifier.predicate = { kind: 'keyword', any: kws };
    return grant({ by: 'creature', targetIn: true, targetOf: 'creature', effects: [e] });
  },
  // "Whenever you hit a creature that is within the zone, that attack deals 1d6 extra radiant damage"; "When you hit any
  // creature that is within the zone, that creature takes 2d6 extra fire damage".
  (s) => {
    const m = /^(?:whenever|when) (you|an ally|any ally|you or an ally) hits? (?:a|an|any) (creature|enemy|target) (?:that is |who is )?(?:with)?in the zone, (?:that attack deals|that (?:creature|enemy|target) takes|it takes) (.+)$/i.exec(strip(s));
    if (!m) return null;
    const effects = rollMods(m[3]);
    if (!effects.length) return null;
    return grant({ by: whoOf(m[1]), targetIn: true, targetOf: m[2].toLowerCase() === 'enemy' ? 'enemy' : 'creature', effects });
  },
  // "Any ally deals 1d6 extra thunder damage when he or she hits an enemy that is within the zone".
  (s) => {
    const m = new RegExp(String.raw`^${SUBJECT} deals? (.+?) when (?:he or she|they|you) hits? (?:a|an|any) (creature|enemy|target) (?:that is |who is )?(?:with)?in the zone$`, 'i').exec(strip(s));
    if (!m) return null;
    const effects = rollMods(m[2]);
    if (!effects.length) return null;
    return grant({ by: whoOf(m[1]), targetIn: true, targetOf: m[3].toLowerCase() === 'enemy' ? 'enemy' : 'creature', effects });
  },
  // "You and your allies gain a +2 power bonus to damage rolls against enemies in the zone", "… a +5 power bonus to damage
  // rolls on attacks against creatures in the zone", "You gain a +1 bonus to attack rolls and a +4 bonus to damage rolls
  // against any enemy within the zone", "You and your allies ignore cover, … when attacking any enemy that is within the
  // zone", "your allies can score critical hits against enemies within the zone on a natural attack roll of 19-20", "Allies
  // gain extra damage equal to 4 on their attacks against targets in the zone", "You gain combat advantage against targets
  // in the zone, and they lose all immunities and resistances against your attacks", "You gain a +2 power bonus to Insight
  // and Perception checks against each creature within the zone".
  (s) => {
    const body = strip(s);
    const m = new RegExp(String.raw`^${SUBJECT} (gains?|have|ignore|can score|deal)\b(.*?)\b(?:against|when attacking) (?:any |each |all )?(enem(?:y|ies)|creatures?|targets?) (?:that (?:is|are) |who (?:is|are) )?(?:with)?in the zone\b(.*)$`, 'i').exec(body);
    if (!m) return null;
    const what = `${m[2]} ${m[3]} ${m[5]}`;
    const targetOf: ZoneFilter = /^enem/i.test(m[4]) ? 'enemy' : 'creature';
    const by = whoOf(m[1]);
    // Skill checks against a creature in the zone.
    const sk = /(?:^|\s)([+-]\d+)\s+(?:(power|item|untyped)\s+)?bonus to ([A-Z][a-z]+(?:,? (?:and )?[A-Z][a-z]+)*) checks\b/.exec(what);
    if (sk) {
      const skills = sk[3].split(/,\s*(?:and\s+)?|\s+and\s+/).map(x => x.trim().toLowerCase()).filter(Boolean);
      return grant({ by, targetIn: true, targetOf, effects: skills.map(skill => mod('skill', parseInt(sk[1], 10), { skill, type: (sk[2]?.toLowerCase() ?? 'untyped') as Modifier['type'] })) });
    }
    const effects = rollMods(`${m[2] === 'ignore' ? 'ignore' : m[2]} ${what}`);
    if (!effects.length) return null;
    return grant({ by, targetIn: true, targetOf, effects });
  },
  // "While your spirit companion is within the zone, your spirit powers gain a +3 bonus to damage rolls".
  (s) => {
    const m = /^while your spirit companion is (?:with)?in the zone, your ([a-z]+) powers gain (.+)$/i.exec(strip(s));
    if (!m) return null;
    const effects = rollMods(m[2]);
    if (!effects.length) return null;
    for (const e of effects) if (e.kind === 'modifier') e.modifier.predicate = { kind: 'keyword', any: [m[1].toLowerCase()] };
    return grant({ by: 'self', companionIn: true, effects });
  },
  // "You also gain darkvision while the zone persists" — the owner, for as long as the zone stands.
  (s) => {
    if (!/^you (?:also )?gain darkvision while the zone (?:persists|lasts|remains)$/i.test(strip(s))) return null;
    return grant({ by: 'self', effects: [{ kind: 'condition', condition: 'custom', duration: 'encounter', data: { grantsTrait: 'darkvision' } } as Effect] });
  },

  // ── What a creature has inside, scoped ───────────────────────────────────────────────────────────────────────────────
  // "The bonus applies to melee attacks and ranged attacks".
  (s) => {
    const m = /^the bonus(?:es)? appl(?:y|ies) (?:only )?to ((?:(?:melee|ranged|close|area)(?: attacks)?(?:,| and| or)?\s*)+)$/i.exec(strip(s));
    return m ? { scopeAttack: attackKindsIn(m[1]) } : null;
  },
  // "You and your allies have darkvision while in the zone".
  (s) => {
    const m = new RegExp(String.raw`^(?:while (?:with)?in the zone,\s*)?${SUBJECT} (?:have|gain) darkvision(?: while (?:with)?in the zone)?$`, 'i').exec(strip(s));
    if (!m) return null;
    const f = whoOf(m[1]);
    return { fx: { whileInside: [{ kind: 'condition', condition: 'custom', duration: 'encounter', data: { grantsTrait: 'darkvision' } } as Effect], filters: { whileInside: f } } };
  },
  // "While within the zone, you and your allies are insubstantial against opportunity attacks[, but … instead insubstantial
  // against attacks that target Reflex]".
  (s) => {
    const m = new RegExp(String.raw`^(?:while (?:with)?in the zone,\s*)?${SUBJECT} (?:are|is) insubstantial against (opportunity attacks|attacks that target (?:AC|Fortitude|Reflex|Will))(?:, but [^,]*? (?:are|is) instead insubstantial against (attacks that target (?:AC|Fortitude|Reflex|Will)))?$`, 'i').exec(strip(s));
    if (!m) return null;
    const scope = m[3] ?? m[2];
    // 0.8.365 (lane Z3): the defense's key ('ref'), not its word ('reflex') — the engine compares the attack's own `vs`.
    const word = /target (AC|Fortitude|Reflex|Will)/i.exec(scope)?.[1].toLowerCase();
    const vs = word ? ({ ac: 'ac', fortitude: 'fort', reflex: 'ref', will: 'will' } as Record<string, DefenseKey>)[word] : undefined;
    const data = vs ? { halvesVs: { vs: [vs] } } : { halvesVs: { opportunity: true as const } };
    return { fx: { whileInside: [{ kind: 'condition', condition: 'custom', duration: 'encounter', data: { ...data, label: `insubstantial against ${scope.toLowerCase()}` } } as Effect], filters: { whileInside: whoOf(m[1]) } } };
  },
  // "You and your allies have partial cover against ranged attacks while in the zone" — a +2 to all defenses against those.
  (s) => {
    const m = new RegExp(String.raw`^${SUBJECT} (?:have|gain) (partial|superior) cover against ((?:(?:melee|ranged|close|area)(?: attacks)?(?:,| and| or)?\s*)+)(?:while (?:with)?in the zone)?$`, 'i').exec(strip(s));
    if (!m) return null;
    return { fx: { whileInside: [{ kind: 'defenseBonus', value: /superior/i.test(m[2]) ? 5 : 2, which: 'all', duration: 'encounter', bonusType: 'untyped', against: { attackType: attackKindsIn(m[3]) } } as Effect], filters: { whileInside: whoOf(m[1]) } } };
  },
  // "While in the zone, you and each ally gain a +3 power bonus to all defenses against traps"; "… against attacks that deal
  // cold, fire, lightning, or thunder damage, as well as the attacks of elemental enemies".
  (s) => {
    const m = new RegExp(String.raw`^(?:while (?:with)?in the zone,\s*)?${SUBJECT}(?: (?:with)?in the zone)? gains? an? \+(\d+) (?:(power|item|untyped)\s+)?bonus to (all defenses|AC|Fortitude|Reflex|Will) against (traps|attacks that deal ([a-z, ]+?) damage(?:, as well as the attacks of ([a-z]+) enemies)?)$`, 'i').exec(strip(s));
    if (!m) return null;
    const which = /^all/i.test(m[4]) ? 'all' : m[4].toLowerCase();
    const base = { kind: 'defenseBonus', value: parseInt(m[2], 10), which, duration: 'encounter', bonusType: (m[3]?.toLowerCase() ?? 'untyped') } as const;
    const list: Effect[] = [];
    if (/^traps$/i.test(m[5])) list.push({ ...base, against: { trap: true } } as unknown as Effect);
    else {
      list.push({ ...base, against: { keyword: m[6].split(/,\s*(?:or\s+|and\s+)?|\s+(?:or|and)\s+/).map(x => x.trim().toLowerCase()).filter(Boolean) } } as unknown as Effect);
      if (m[7]) list.push({ ...base, against: { creatureType: [m[7].toLowerCase()] } } as unknown as Effect);
    }
    return { fx: { whileInside: list, filters: { whileInside: whoOf(m[1]) } } };
  },
  // "a +2 power bonus to saving throws against ongoing fire damage and ongoing acid damage"; "a +2 bonus to saving throws to
  // end ongoing damage" (a clause cut from its subject — the side the zone's other bonus names).
  (s) => {
    const m = /^(?:(.+?) gains? )?an? \+(\d+) (?:(power|item|untyped)\s+)?bonus to saving throws (?:against|to end) ((?:ongoing (?:[a-z]+ )?damage(?:,? (?:and|or) )?)+)$/i.exec(strip(s));
    if (!m) return null;
    const types = [...m[4].toLowerCase().matchAll(/ongoing ([a-z]+) damage/g)].map(x => x[1]);
    const e = mod('save', parseInt(m[2], 10), { type: (m[3]?.toLowerCase() ?? 'untyped') as Modifier['type'], against: { keyword: types.length ? types : ['ongoing'] } });
    return { fx: { whileInside: [e], ...(m[1] ? { filters: { whileInside: whoOf(m[1]) } } : {}) } };
  },
  // "resist 5 to all damage against close attacks and area attacks".
  (s) => {
    const m = /^(?:(.+?) gains? )?resist (\d+) (?:to )?(all|[a-z]+)(?: damage)? against ((?:(?:melee|ranged|close|area)(?: attacks)?(?:,| and| or)?\s*)+)$/i.exec(strip(s));
    if (!m) return null;
    return { fx: { whileInside: [{ kind: 'resist', value: parseInt(m[2], 10), type: m[3].toLowerCase(), duration: 'encounter', vsKinds: attackKindsIn(m[4]) } as Effect], ...(m[1] ? { filters: { whileInside: whoOf(m[1]) } } : {}) } };
  },
  // "grant combat advantage to melee and close attacks while within the zone" (its subject is the clause before's: enemies).
  (s) => {
    const m = /^(?:(enemies|creatures|any enemy|each enemy) )?(?:treat the zone as difficult terrain and )?grants? combat advantage to ((?:(?:melee|ranged|close|area)(?: attacks)?(?:,| and| or)?\s*)+)(?:while (?:with)?in the zone)?$/i.exec(strip(s));
    if (!m) return null;
    return { fx: { grantCA: true, grantCAvs: attackKindsIn(m[2]), filters: { grantCA: m[1] ? whoOf(m[1]) : 'enemy' } } };
  },
  // "The zone grants superior cover against ranged attacks made through it that target AC or Reflex".
  (s) => {
    const m = /^the (?:zone|wall) (?:grants|provides) (superior cover|cover|partial cover) against ((?:(?:melee|ranged|close|area)(?: attacks)?(?:,| and| or)?\s*)+)made through it(?: that target ((?:AC|Fortitude|Reflex|Will)(?:,? (?:or|and) (?:AC|Fortitude|Reflex|Will))*))?$/i.exec(strip(s));
    if (!m) return null;
    const vs = m[3] ? [...m[3].matchAll(/AC|Fortitude|Reflex|Will/gi)].map(x => ({ ac: 'ac', fortitude: 'fort', reflex: 'ref', will: 'will' } as Record<string, DefenseKey>)[x[0].toLowerCase()]) : undefined;
    return { fx: { coverThrough: { level: /superior/i.test(m[1]) ? 'superior' : 'cover', attackType: attackKindsIn(m[2]), ...(vs ? { vs } : {}) } } };
  },
  // "Enemies within the zone cannot shift, teleport, or benefit from invisibility, concealment, or total concealment";
  // "Enemies within the zone cannot teleport, use teleportation powers, or benefit from phasing"; "cannot benefit from
  // phasing or being insubstantial"; "All insubstantial creatures lose that quality while in the zone"; "All effects of
  // concealment (including invisibility) are negated within the zone".
  (s) => {
    const body = strip(s);
    let who: ZoneFilter | null = null;
    let list = '';
    const m1 = /^(?:while (?:with)?in the zone,\s*)?(enemies|creatures|all creatures|any enemy|each enemy)?(?: (?:with)?in the zone)? (?:cannot|can't) ([^.]+)$/i.exec(body);
    const m2 = /^(?:(?:and )?cannot|can't) (benefit from [^.]+)$/i.exec(body);
    if (m1 && /\b(?:shift|teleport|benefit from)\b/i.test(m1[2]) && !/\b(?:enter|leave|into)\b/i.test(m1[2])) { who = m1[1] ? whoOf(m1[1]) : null; list = m1[2]; }
    else if (m2) list = m2[1];
    const lose = /^all (insubstantial|phasing) creatures lose that quality(?: while (?:with)?in the zone)?$/i.exec(body);
    const negated = /^all effects of concealment(?: \(including invisibility\))? are negated (?:with)?in the zone$/i.test(body);
    if (!list && !lose && !negated) return null;
    const effects: Effect[] = [];
    const cond = (c: ConditionKind): Effect => ({ kind: 'condition', condition: c, duration: 'encounter' } as Effect);
    const sup = (t: 'insubstantial' | 'phasing'): Effect => ({ kind: 'suppressTrait', trait: t, duration: 'encounter' } as Effect);
    if (lose) { effects.push(sup(lose[1].toLowerCase() as 'insubstantial' | 'phasing')); who = 'creature'; }
    if (negated) { effects.push(cond('concealmentDenied')); who = 'creature'; }
    if (list) {
      if (/\bshift\b/i.test(list)) effects.push(cond('cannotShift'));
      if (/\bteleport\b/i.test(list)) effects.push(cond('cannotTeleport'));
      if (/\b(?:invisibility|concealment)\b/i.test(list)) effects.push(cond('concealmentDenied'));
      if (/\bphasing\b/i.test(list)) effects.push(sup('phasing'));
      if (/\binsubstantial\b/i.test(list)) effects.push(sup('insubstantial'));
      // Every word of the list must be one of these.
      const rest = list.replace(/\b(?:shift|teleport|use teleportation powers|benefit from|invisibility|total concealment|concealment|phasing|being insubstantial|insubstantial|or|and)\b|,/gi, '').trim();
      if (rest) return null;
    }
    if (!effects.length) return null;
    return { fx: { whileInside: effects, ...(who ? { filters: { whileInside: who } } : {}) } };
  },

  // ── Some creatures only (a table of its own) ─────────────────────────────────────────────────────────────────────────
  // "Any undead creature that ends its turn in the zone takes 5 radiant damage"; "Any bloodied ally who starts his or her turn
  // within the zone regains 10 hit points"; "Any enemy marked by you that enters the zone is knocked prone"; "If an undead
  // creature ends its turn within the zone, you push it 1 square as a free action".
  (s) => {
    const body = strip(s);
    const m = /^(any|each|if an?|an?) (bloodied |nonbloodied |undead |elemental |aberrant |shadow )?(creature|enemy|ally)( marked by you)? (that|who|which)? ?((?:enters?|starts?|ends?) (?:the zone|(?:his or her|its|their) turn (?:in|within) the zone|(?:his or her|its|their) turn there))(,? (.+))$/i.exec(body);
    if (!m || (!m[2] && !m[4])) return null;
    const only: ZoneOnly = {};
    const w = (m[2] ?? '').trim().toLowerCase();
    if (w === 'bloodied') only.bloodied = true;
    else if (w === 'nonbloodied') only.bloodied = false;
    else if (w) only.creatureType = [w];
    if (m[4]) only.markedByOwner = true;
    let tail = m[8].trim();
    // "you push it 1 square as a free action" — the owner's push of the creature the zone ticks for.
    tail = tail.replace(/^you (push|pull|slide) (?:it|that creature|the creature) (\d+) squares?(?: as a free action)?$/i, (_x, v: string, n: string) => `is ${v === 'push' ? 'pushed' : v === 'pull' ? 'pulled' : 'slid'} ${n} square${n === '1' ? '' : 's'}`);
    const noun = m[3].toLowerCase();
    return { scoped: { text: `${noun === 'creature' ? 'Any creature' : `Any ${noun}`} that ${m[6]} ${tail.replace(/^,?\s*/, '')}.`, only } };
  },
  // "Creatures that have the shadow origin or the undead keyword treat the zone as difficult terrain".
  (s) => {
    const m = /^creatures (?:that have|with) (?:the )?(.+?) treat the zone as difficult terrain$/i.exec(strip(s));
    if (!m) return null;
    const types = creatureTypesIn(m[1]);
    if (!types.length) return null;
    return { scoped: { text: 'The zone is difficult terrain.', only: { creatureType: types } } };
  },
  // "Each bloodied ally within the zone gains regeneration 5 while within the zone" — regeneration while bloodied.
  (s) => {
    const m = /^(?:each|any) bloodied (ally|creature|enemy) (?:with)?in the zone gains? regeneration (\d+)(?: while (?:with)?in the zone)?$/i.exec(strip(s));
    if (!m) return null;
    return { fx: { whileInside: [{ kind: 'regeneration', amount: parseInt(m[2], 10), whileBloodied: true, duration: 'encounter' } as Effect], filters: { whileInside: whoOf(m[1]) } } };
  },
  // "whenever you or an ally within the zone makes an attack against an aberrant creature, the attack deals 10 extra psychic
  // damage" — what a creature inside has, against creatures of a kind.
  (s) => {
    const m = /^(?:in addition,?\s*)?(?:whenever|when) (you or an ally|an ally|any ally|you) (?:with)?in the zone makes an attack against (?:an?|any) ([a-z]+) (?:creature|enemy|target), the attack deals (.+)$/i.exec(strip(s));
    if (!m) return null;
    const effects = rollMods(m[3]);
    if (!effects.length) return null;
    for (const e of effects) if (e.kind === 'modifier') e.modifier.predicate = { kind: 'target.creatureType', any: [m[2].toLowerCase()] };
    return { fx: { whileInside: effects, filters: { whileInside: /^you or/i.test(m[1]) ? 'allyOrSelf' : whoOf(m[1]) } } };
  },

  // ── Saving throws the zone grants ─────────────────────────────────────────────────────────────────────────────────────
  // "any ally who starts his or her turn within the zone can make a saving throw against a dominating or stunning effect";
  // "each ally who starts his or her turn in the zone can make a saving throw against an effect caused by a trap that a save
  // can end"; "Any ally that starts its turn in the zone and is slowed, immobilized, or taking ongoing cold damage makes a
  // saving throw [for each such condition]"; "If an ally within the zone is under a dazed, dominated, or stunned condition
  // that a save can end, the ally can make a saving throw against each of those conditions at the start of his or her turn".
  (s) => {
    const body = strip(s.replace(/^in addition,?\s*/i, ''));
    const a = /^(any|each) (ally|creature|enemy) (?:who|that) starts (?:his or her|its|their) turn (?:with)?in the zone (?:can make|makes) a saving throw against (?:an? |each )?(.+?)(?: effect)?(?: that a save can end)?$/i.exec(body);
    const b = /^(any|each) (ally|creature|enemy) (?:who|that) starts (?:his or her|its|their) turn (?:with)?in the zone and is (.+?) makes a saving throw( for each such condition)?$/i.exec(body);
    const c = /^if an? (ally|creature|enemy) (?:with)?in the zone is under an? (.+?) condition that a save can end, the (?:ally|creature|enemy) can make a saving throw against each of those conditions at the start of (?:his or her|its|their) turn\b/i.exec(body);
    let filter: ZoneFilter; let what: string; let each = false;
    if (a) { filter = whoOf(a[2]); what = a[3]; }
    else if (b) { filter = whoOf(b[2]); what = b[3]; each = !!b[4]; }
    else if (c) { filter = whoOf(c[1]); what = c[2]; each = true; }
    else return null;
    const save: Record<string, unknown> = { kind: 'save', against: 'any' };
    if (/\bcaused by a trap\b/i.test(what)) save.sourceObject = true;
    else {
      const conds = conditionsIn(what);
      const ongoing = /\bongoing (?:([a-z]+) )?damage\b/i.exec(what);
      if (ongoing) { conds.push('ongoing'); if (ongoing[1]) save.ongoingType = ongoing[1].toLowerCase(); }
      if (!conds.length) return null;
      save.conditions = conds;
    }
    if (each) save.each = true;
    // 0.8.365 (lane Z3): named effects without "that a save can end" are offered whatever their clock.
    if (!save.sourceObject && !/\bthat a save can end\b/i.test(body)) save.anyEnds = true;
    return { fx: { onStartTurn: [save as unknown as Effect], filters: { onStartTurn: filter } } };
  },
  // "On a success, one of those conditions ends" / "On a success, that condition ends" — the save's own.
  (s) => (/^on a success, (?:one of those conditions|that condition|the condition) ends$/i.test(strip(s)) ? { fx: {} } : null),

  // ── Movement at the zone's edge ───────────────────────────────────────────────────────────────────────────────────────
  (s) => {
    const body = strip(s);
    const m = /^(no creature|creatures|enemies|any enemy|each enemy|(?:elemental|undead|dazed|aberrant|shadow) (?:enemies|creatures))(?: outside the zone)? (?:can|can't|cannot) (willingly )?(enter|leave) (?:the zone|it)( by any means(?:, including forced movement and teleportation)?)?$/i.exec(body);
    if (!m) return null;
    if (/^no creature can enter$/i.test(`${m[1]} can ${m[3]}`)) return null;
    const subj = m[1].toLowerCase();
    const enter = m[3].toLowerCase() === 'enter';
    if (/^no creature/.test(subj) && !/can /i.test(body.slice(m[1].length, m[1].length + 5))) return null;
    const fx: ZoneEffects = enter ? { noEnter: true } : m[4] ? { noLeaveAny: true } : { noLeave: true };
    fx.filters = { move: /^no creature|^creatures|^dazed/.test(subj) ? 'creature' : 'enemy' };
    const types = creatureTypesIn(subj);
    const conds = conditionsIn(subj);
    if (types.length || conds.length) return { fx: { ...fx, only: { ...(types.length ? { creatureType: types } : {}), ...(conds.length ? { conditions: conds } : {}) } } };
    return { fx };
  },
  (s) => {
    const body = strip(s);
    if (/^(?:enemies|creatures)(?: outside the zone)? (?:cannot|can't) teleport into (?:the zone|it)$/i.test(body)) return { fx: { noTeleportIn: true, filters: { move: /^enem/i.test(body) ? 'enemy' : 'creature' } } };
    if (/^(?:enemies|creatures) (?:can't|cannot) be (?:pulled|pushed|slid)(?:(?:,| or)+ (?:pulled|pushed|slid))* (?:to|into) a square (?:with)?in the zone$/i.test(body)) return { fx: { noForcedIn: true, filters: { move: /^enem/i.test(body) ? 'enemy' : 'creature' } } };
    {
      const m = /^when (?:any|an) (enemy|creature) enters a square (?:with)?in the zone, its move ends$/i.exec(body)
        ?? /^(?:any|each) (enemy|creature) that enters the zone ends (?:its|their) (?:current )?move(?:ment)?$/i.exec(body);
      if (m) return { fx: { stopOnEnter: /a square/i.test(body) ? 'square' : true, filters: { move: whoOf(m[1]) } } };
    }
    {
      const m = /^(enemies|creatures) must spend (\d+) extra squares? of movement to enter the zone$/i.exec(body);
      if (m) return { fx: { enterCost: parseInt(m[2], 10), filters: { move: whoOf(m[1]) } } };
    }
    {
      const m = /^leaving the zone costs (enemies|creatures) (\d+) extra squares? of movement$/i.exec(body);
      if (m) return { fx: { leaveCost: parseInt(m[2], 10), filters: { move: whoOf(m[1]) } } };
    }
    {
      const m = /^if willingly entering a square (?:with)?in the zone would bring an (enemy|creature) closer to you, entering that square costs the (?:enemy|creature) (\d+) extra squares? of movement$/i.exec(body);
      if (m) return { fx: { closerCost: parseInt(m[2], 10), filters: { move: whoOf(m[1]) } } };
    }
    {
      const m = /^when (?:any|an) (enemy|creature) charges, its movement cannot include any square of (?:the ground in )?the zone$/i.exec(body);
      if (m) return { fx: { noCharge: true, filters: { move: whoOf(m[1]) } } };
    }
    {
      const m = new RegExp(String.raw`^${SUBJECT} can ignore (?:hindering terrain and )?difficult terrain (?:and hindering terrain )?in the zone$`, 'i').exec(body);
      if (m) return { fx: { ignoreTerrain: true, filters: { ignoreTerrain: whoOf(m[1]) } } };
    }
    return null;
  },
  // "Any creature that ends its move in the web is immobilized (save ends)"; "When a creature other than you ends its movement
  // within the zone, you can slide that creature 3 squares as a free action".
  (s) => {
    const body = strip(s);
    const a = /^(?:any|each) (creature|enemy) that ends its move(?:ment)? in (?:the zone|the web|it) is ([a-z]+) \(save ends\)$/i.exec(body);
    if (a) {
      const c = CONDITION_WORDS[a[2].toLowerCase()];
      if (!c) return null;
      return { fx: { onEndMove: [{ kind: 'condition', condition: c, duration: 'saveEnds' } as Effect], filters: { onEndMove: whoOf(a[1]) } } };
    }
    const b = /^when (?:a|any) (creature|enemy)( other than you)? ends its move(?:ment)? (?:with)?in the zone, you (?:can )?(slide|push|pull) that (?:creature|enemy) (?:up to )?(\d+) squares?(?: as a free action)?$/i.exec(body);
    if (b) {
      const side: ZoneEffects = { onEndMove: [{ kind: 'forcedMove', move: b[3].toLowerCase(), squares: parseInt(b[4], 10) } as unknown as Effect], filters: { onEndMove: whoOf(b[1]) }, ...(b[2] ? { exceptOwner: true as const } : {}) };
      return { fx: side };
    }
    return null;
  },
  // "when any enemy attempts to leave a square in the zone, the creature must succeed on a saving throw or be immobilized until
  // the start of its next turn".
  (s) => {
    const m = /^when (?:any|an) (enemy|creature) attempts to leave a square (?:with)?in the zone, the creature must succeed on a saving throw or be ([a-z]+) until the (start|end) of its next turn$/i.exec(strip(s));
    if (!m) return null;
    const c = CONDITION_WORDS[m[2].toLowerCase()];
    if (!c) return null;
    return { fx: { leaveSquareSave: [{ kind: 'condition', condition: c, duration: m[3].toLowerCase() === 'start' ? 'sont' : 'eont' } as Effect], filters: { move: whoOf(m[1]) } } };
  },
  // "Once per turn, when a creature other than you enters the zone or ends its turn there, you can slide that creature up to 2
  // squares as a free action"; "When any enemy enters the zone, you can use an opportunity action to deal 3 damage to that
  // enemy" — the owner's act on the creature the zone ticks for.
  (s) => {
    const body = strip(s);
    const m = /^(once per turn, )?when (?:a|an|any) (creature|enemy)( other than you)? (enters the zone(?: or ends its turn there)?), you (?:can|may) (?:use an opportunity action to |use a free action to )?(slide|push|pull|deal) (?:that (?:creature|enemy) (?:up to )?(\d+) squares?|(\d+) damage to that (?:creature|enemy))(?: as (?:a free|an opportunity) action)?$/i.exec(body);
    if (!m) return null;
    const verb = m[5].toLowerCase();
    const text = verb === 'deal' ? `Any ${m[2].toLowerCase()} that ${m[4]} takes ${m[7]} damage.` : `Any ${m[2].toLowerCase()} that ${m[4]} is ${verb === 'push' ? 'pushed' : verb === 'pull' ? 'pulled' : 'slid'} ${m[6]} squares.`;
    return { scoped: { text, ...(m[3] ? { exceptOwner: true as const } : {}), ...(m[1] ? { oncePerTurn: true as const } : {}) } };
  },

  // ── Singles that fall out of these ────────────────────────────────────────────────────────────────────────────────────
  // "The zone ends at the end of your turn if you are within the zone".
  (s) => (/^the zone ends at the end of your turn if you are (?:with)?in (?:the zone|it)$/i.test(strip(s)) ? { fx: { endsIfOwnerInside: true } } : null),
  // "Your allies don't take this penalty while adjacent to your spirit companion".
  (s) => (/^your allies (?:don't|do not) take this penalty while adjacent to your spirit companion$/i.test(strip(s)) ? { fx: { penaltyExempt: 'alliesByCompanion' } } : null),
  // "The zone is heavily obscured, and squares adjacent to it are lightly obscured" — the ring conceals.
  (s) => {
    const m = /^(.+?),? and (?:the )?squares adjacent to (?:it|the zone) are lightly obscured$/i.exec(strip(s));
    return m ? { fx: { ringConcealment: true }, rest: `${m[1]}.` } : null;
  },
  // "Creatures in the zone or adjacent to it take a -2 penalty to attack rolls and saving throws" — the squares beside count.
  (s) => {
    const m = /^(.+?) in the zone or adjacent to it (.+)$/i.exec(strip(s));
    return m ? { fx: { orAdjacent: true }, rest: `${m[1]} in the zone ${m[2]}.` } : null;
  },
  // "Any ally within the zone who hits with an attack deals 2d6 extra radiant damage or regains hit points equal to your
  // primary ability modifier" — the ally's choice at each hit.
  (s) => (/\bwho hits with an attack deals\b[^.]*\bor regains\b/i.test(s) ? { note: `${strip(s)} — by hand: a choice made at each hit (extra damage or hit points) — the table has no input for it` } : null),
  // 0.8.365 (lane Z3): "When any enemy in the zone attacks a creature, the creature has partial concealment against that enemy"
  // — an enemy inside attacks at -2 (concealment), whoever it attacks.
  (s) => (/^when (?:any|an) enemy (?:with)?in the zone attacks a creature, the creature has (?:partial )?concealment against that enemy$/i.test(strip(s))
    ? grant({ by: 'enemy', selfIn: true, targetOf: 'creature', effects: [mod('attack', -2, { source: 'concealment', type: 'untyped', predicate: { kind: 'attackType', any: ['melee', 'ranged'] } })] })
    : null),
  // 0.8.365 (lane Z3): an event the engine raises (zoneEvents1206.ts) — "When any ally within the zone hits an enemy, …".
  (s) => { const e = readZoneEvent1206(s); return e ? { event: e } : null; },
  (s) => { const l = readOwnerLeave1206(s); return l ? { leaveTail: l } : null; },
];

/** A whole sentence read by kind, or null. A sentence of two clauses joined by ", and" ("Elemental enemies cannot willingly
 *  enter the zone, and you and each ally in the zone gain …") is read clause by clause when the whole is not one kind — both
 *  clauses must be read (a kind, or words the clause reader reads, given back as `rest`). */
export function readZoneGap1206(sentence: string): ZoneGapRead | null {
  const s = sentence.trim();
  for (const k of KINDS) {
    const r = k(s);
    if (r) return r;
  }
  const m = /^(.+?),\s+and\s+(.+)$/.exec(s);
  if (!m) return null;
  const a = readOne(m[1]);
  const b = readOne(cap(m[2]));
  if (!a && !b) return null;
  // The clause no kind reads goes to the clause reader as a sentence of its own (with the first clause's locative when it
  // has none: "While within the zone, enemies cannot teleport and …").
  const lead = /^(while (?:with)?in the zone,\s*)/i.exec(m[1])?.[1] ?? '';
  const parts = [a ?? { rest: `${strip(m[1])}.` }, b ?? { rest: `${lead && !/^while\b/i.test(m[2]) ? lead : ''}${lead ? m[2] : cap(m[2])}`.replace(/[.\s]*$/, '.') }];
  const out: ZoneGapRead = {};
  const fx: ZoneEffects[] = [];
  for (const p of parts) {
    if (p.fx) fx.push(p.fx);
    if (p.scoped) out.scoped = p.scoped;
    if (p.rest) out.rest = out.rest ? `${out.rest} ${p.rest}` : p.rest;
    if (p.note) out.note = out.note ? `${out.note}; ${p.note}` : p.note;
    if (p.scopeAttack) out.scopeAttack = p.scopeAttack;
  }
  if (fx.length) out.fxs = fx;
  return out;
}
function readOne(s: string): ZoneGapRead | null {
  for (const k of KINDS) {
    const r = k(s.trim());
    if (r) return r;
  }
  return null;
}

/** Clauses cut from a sentence whose other clauses are read, now applied: the healing surge value, extra damage dice from
 *  inside (each as what the creature has while inside, for the sentence's own subject). */
export const CLAUSE_READS: Array<{ re: RegExp; fx: (m: RegExpExecArray, subject: ZoneFilter) => ZoneEffects }> = [
  { re: /,?\s*and adds? (\d+) to (?:his or her|its|their) healing surge value/i, fx: (m, f) => ({ whileInside: [mod('surgeHealing', parseInt(m[1], 10), { type: 'untyped' })], filters: { whileInside: f } }) },
  { re: /,?\s*and their attacks deal (\d+d\d+) extra damage/i, fx: (m, f) => ({ whileInside: [mod('damage', 0, { type: 'untyped', dice: m[1] })], filters: { whileInside: f } }) },
  { re: /,?\s*and their melee attacks ignore the insubstantial quality/i, fx: (_m, f) => ({ whileInside: [mod('ignoreInsubstantial', 1, { type: 'untyped', predicate: { kind: 'attackType', any: ['melee'] } })], filters: { whileInside: f } }) },
  { re: /,?\s*and can negate being (?:pulled|pushed|slid)(?:(?:,| or)+ (?:pulled|pushed|slid))*/i, fx: (_m, f) => ({ whileInside: [{ kind: 'condition', condition: 'custom', duration: 'encounter', data: { label: 'can negate being pulled, pushed, or slid', negatesForced: true } } as unknown as Effect], filters: { whileInside: f } }) },
];
export { whoOf as zoneSubjectOf1206, cap as capitalize1206 };

/** Merge a part into a zone table: lists join, scalars set, filters merge. A part whose `whileInside` filter clashes with the
 *  table's goes to a side of its own (`sides`). */
export function mergeZoneFx1206(into: ZoneEffects, part: ZoneEffects, sides: ZoneEffects[]): void {
  // A part for some creatures only (`only` — "Elementals cannot enter the zone") is a table of its own, so the scope does not
  // narrow what the rest of the zone does; one with the same scope takes it.
  if (part.only) {
    const key = JSON.stringify(part.only);
    const host = sides.find(x => JSON.stringify(x.only ?? null) === key && !x.exceptOwner && !x.oncePerTurn);
    if (host) { const { only: _o, ...restOnly } = part; mergeZoneFx1206(host, restOnly, []); } else sides.push({ ...part });
    return;
  }
  const pf = part.filters?.whileInside;
  const tf = into.filters?.whileInside ?? (into.whileInside?.length ? into.filter : undefined);
  if (part.whileInside?.length && pf && tf && pf !== tf) {
    const host = sides.find(x => (x.filters?.whileInside ?? x.filter) === pf && !x.only) ?? (sides.push({ filter: pf, filters: { whileInside: pf } }), sides[sides.length - 1]);
    (host.whileInside ??= []).push(...part.whileInside);
    const rest = { ...part, whileInside: undefined, filters: { ...part.filters, whileInside: undefined } };
    mergeZoneFx1206(into, rest, sides);
    return;
  }
  for (const [k, v] of Object.entries(part) as Array<[keyof ZoneEffects, unknown]>) {
    if (v === undefined) continue;
    if (k === 'filters') {
      for (const [fk, fv] of Object.entries(v as Record<string, ZoneFilter | undefined>)) if (fv) (into.filters ??= {})[fk as keyof NonNullable<ZoneEffects['filters']>] = fv;
      continue;
    }
    const cur = into[k] as unknown;
    if (Array.isArray(v)) (into as Record<string, unknown>)[k] = [...((cur as unknown[]) ?? []), ...v];
    else (into as Record<string, unknown>)[k] = v;
  }
}

/** What `parseZoneText` does with the parts read whole (called once the clause reader has read the rest): the fields join the
 *  zone's table (a side when their filter clashes), each scoped sentence is read into a table of its own (merged with one of the
 *  same scope), and "The bonus applies to melee attacks and ranged attacks" scopes the zone's attack and damage bonuses. */
export function applyZoneGaps1206(
  effects: ZoneEffects,
  sides: ZoneEffects[],
  notAutomated: string[],
  lifted: { fx: ZoneEffects[]; scoped: Array<NonNullable<ZoneGapRead['scoped']>>; scopeAttack?: AttackKind[]; events?: ZoneEventRead1206[]; leaves?: string[] },
  parse: (text: string) => { effects: ZoneEffects; notAutomated: string[] },
): void {
  for (const part of lifted.fx) mergeZoneFx1206(effects, part, sides);
  // 0.8.365 (lane Z3): an event's tail is read by the clause reader as a start-of-turn tick would be; one it cannot read
  // whole stays by hand, with the event named.
  for (const ev of lifted.events ?? []) {
    const sub = parse(`Any creature that starts its turn in the zone ${ev.tail}.`);
    const list = sub.effects.onStartTurn ?? [];
    if (!list.length || sub.notAutomated.length) { notAutomated.push(`${ev.text} — by hand, when ${ev.text.replace(/^(?:when|whenever|if)\s+/i, '').replace(/,.*$/, '')}`); continue; }
    const { tail: _t, ...spec } = ev;
    (effects.onEvent ??= []).push({ ...spec, effects: list });
  }
  for (const tail of lifted.leaves ?? []) {
    const sub = parse(`Any creature that leaves the zone ${tail}.`);
    if (!sub.effects.onLeave?.length || sub.notAutomated.length) { notAutomated.push(`When you leave the zone, you ${tail} — by hand, when you leave the zone`); continue; }
    mergeZoneFx1206(effects, { onLeave: sub.effects.onLeave, filters: { onLeave: 'self' } }, sides);
  }
  for (const sc of lifted.scoped) {
    const sub = parse(sc.text);
    notAutomated.push(...sub.notAutomated);
    // 0.8.365 (lane Z3): "or increase their vulnerability … by 10" — the vulnerability read adds to one the creature has.
    if (sc.vulnIncrease) sub.effects.whileInside = sub.effects.whileInside?.map(e => (e.kind === 'vulnerable' ? { ...e, increase: true as const } : e));
    const table: ZoneEffects = { ...sub.effects, ...(sc.only ? { only: sc.only } : {}), ...(sc.exceptOwner ? { exceptOwner: true as const } : {}), ...(sc.oncePerTurn ? { oncePerTurn: true as const } : {}) };
    const key = JSON.stringify([sc.only ?? null, !!sc.exceptOwner, !!sc.oncePerTurn]);
    const same = sides.find(x => JSON.stringify([x.only ?? null, !!x.exceptOwner, !!x.oncePerTurn]) === key && (x.only || x.exceptOwner || x.oncePerTurn));
    if (same) mergeZoneFx1206(same, table, sides);
    else sides.push(table);
  }
  if (lifted.scopeAttack?.length) {
    for (const t of [effects, ...sides]) {
      for (const e of t.whileInside ?? []) {
        if (e.kind === 'modifier' && (e.modifier.applies === 'attack' || e.modifier.applies === 'damage')) {
          const p = e.modifier.predicate;
          e.modifier.predicate = !p || p.kind === 'always' ? { kind: 'attackType', any: lifted.scopeAttack } : { kind: 'and', all: [p, { kind: 'attackType', any: lifted.scopeAttack }] };
        }
      }
      // An attack bonus held for some attacks only is a modifier with the attack's kind as its condition.
      t.whileInside = t.whileInside?.map(e => e.kind === 'attackBonus'
        ? mod('attack', e.value, { type: e.bonusType ?? 'power', predicate: { kind: 'attackType', any: lifted.scopeAttack! } })
        : e);
    }
  }
}
