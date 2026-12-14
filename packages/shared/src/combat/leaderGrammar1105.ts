/**
 * 0.8.351 — lane O-LEADERS (the D-LEADERS and D-RUNS leftovers, Nov 5): the compile-side readers, kept in one module so
 * the merge of many lanes is an import union. Each reader is called from one place in effectText.ts / compileFeature.ts
 * with a minimal edit and pinned by packages/shared/tests/combat/o-leaders-1105-*.test.ts against the prod text it was
 * written from (ids in each test file's header).
 */
import type { Effect, PowerDef, TriggerDef } from './types.js';

const camelKey = (name: string): string => {
  const words = name.toLowerCase().replace(/[^a-z0-9 ]+/g, '').trim().split(/\s+/).filter(Boolean);
  return words.map((w, i) => (i === 0 ? w : w[0].toUpperCase() + w.slice(1))).join('');
};

// ── Elemental Breach and Breaching Action (warden, Dragon 383) ───────────────────────────────────────────────────────

/** The five types Elemental Breach offers, in its printed order (the automatic paths take the first). */
export const ELEMENTAL_BREACH_TYPES = ['acid', 'cold', 'fire', 'lightning', 'thunder'] as const;

/**
 * Breaching Action: "… each enemy you have marked takes damage equal to your Constitution modifier OF A TYPE MATCHING THE
 * TYPE YOU CHOSE FOR YOUR ELEMENTAL BREACH CLASS FEATURE." The words come off the clause (the damage grammar reads the
 * rest) and the damage that clause produced carries the feature's choice (`DamageSpec.typeFromChoice`). Null for any
 * other clause.
 */
export function chosenTypeClause(clause: string): { clause: string; key: string } | null {
  const m = /\s*,?\s*of a (?:damage )?type matching the (?:damage )?type you chose for your ([A-Za-z' ]+?)(?: class feature)?(?=\s*[.,;]?\s*$)/i.exec(clause);
  if (!m) return null;
  return { clause: clause.slice(0, m.index) + clause.slice(m.index + m[0].length), key: camelKey(m[1]) };
}

/** Stamps the chosen-type key on every damage effect the clause produced (from index `from` of the list). */
export function stampChosenType(effects: Effect[], from: number, key: string): number {
  let n = 0;
  for (const e of effects.slice(from)) {
    if (e.kind === 'damage' && !e.damage.type.length) { e.damage = { ...e.damage, typeFromChoice: key }; n += 1; }
  }
  return n;
}

/**
 * Elemental Breach (warden class feature, Dragon 383): "After each of your extended rests, choose a damage type from the
 * following: acid, cold, fire, lightning, or thunder. The choice remains until you take your next extended rest, … .
 * Whenever you take damage of the type you chose or you score a critical hit using a warden attack power, each enemy
 * marked by you takes damage of the chosen type equal to your Constitution modifier."
 *
 * The delve has no extended-rest moment, so the choice is asked when each fight begins (`startOfEncounter`, the seat's
 * `chooseEffect` window; every automatic path takes acid, the first printed, and the log says so) and kept on the
 * combatant (`featureChoices.elementalBreach`). The answer: the warden takes damage of that type (`damageTypeChoice`), or
 * crits with a warden attack power → each enemy he has marked takes his Constitution modifier in that type.
 */
export function elementalBreachFeature(text: string, label: string): { triggers: TriggerDef[]; notes: { automated: string[]; noted: string[] } } | null {
  const s = text.replace(/\s+/g, ' ').trim();
  if (!/\bchoose a damage type from the following: acid, cold, fire, lightning, or thunder\b/i.test(s)) return null;
  const body = /\bwhenever you take damage of the type you chose or you score a critical hit using a ([a-z]+) attack power, each enemy marked by you takes damage of the chosen type equal to your (strength|constitution|dexterity|intelligence|wisdom|charisma) modifier\b/i.exec(s);
  if (!body) return null;
  const key = camelKey(label);
  const ability = ({ strength: 'str', constitution: 'con', dexterity: 'dex', intelligence: 'int', wisdom: 'wis', charisma: 'cha' } as const)[body[2].toLowerCase() as 'constitution'];
  const answer = (): Effect[] => [{ kind: 'damage', damage: { ability, type: [], auto: true, typeFromChoice: key }, who: 'eachEnemyMarkedBySelf' }];
  const triggers: TriggerDef[] = [
    {
      when: 'startOfEncounter', who: 'self', actionCost: 'none', auto: true, label: `${label} (the damage type)`, feature: key,
      then: { effects: [{ kind: 'choose', who: 'self', then: [], options: ELEMENTAL_BREACH_TYPES.map(t => ({ label: t, then: [{ kind: 'featureChoice', key, value: t, who: 'self' } as Effect] })) }] },
    },
    { when: 'takesDamage', who: 'self', filter: { damageTypeChoice: key }, actionCost: 'none', auto: true, label, feature: key, then: { effects: answer() } },
    { when: 'crit', who: 'self', filter: { powerClass: [body[1].toLowerCase()] }, actionCost: 'none', auto: true, label, feature: key, then: { effects: answer() } },
  ];
  return {
    triggers,
    notes: {
      automated: [
        `${label}: the damage type is asked when each fight begins (the delve has no extended rest; an automatic seat takes acid, said in the log)`,
        `${label}: taking damage of the chosen type, or a critical hit with a ${body[1].toLowerCase()} attack power, deals your ${body[2]} modifier of that type to each enemy you have marked`,
      ],
      noted: [],
    },
  };
}

// ── Instant Planning + Resourceful Presence: "a different bonus to each target" ────────────────────────────────────

/** "You can grant a different bonus to each target." (Instant Planning's Resourceful Presence line) — the `choose` the
 *  line before it compiled (`readChoiceOf`) is made once per target (`perTarget`). True when the clause was read. */
export function readDifferentPerTarget(clause: string, effects: Effect[]): boolean {
  if (!/^\s*you (?:can|may) (?:grant|give|choose) a different (?:bonus|benefit|option|one) (?:to|for) each (?:target|ally)\s*\.?\s*$/i.test(clause)) return false;
  const last = effects[effects.length - 1];
  if (!last || last.kind !== 'choose' || !last.options?.length) return false;
  last.perTarget = true;
  return true;
}

// ── Improved Resources: "+2 to … the temporary hit points granted by your Resourceful Presence" ─────────────────────

/** Adds `amount` to the temporary hit points a granted trigger hands out (Resourceful Presence's "if the attack hits no
 *  target" grant). True when the effect carried such a grant. */
export function addGrantedTempHp(e: Effect, amount: number): boolean {
  if (e.kind !== 'grantTrigger') return false;
  let hit = false;
  for (const x of e.trigger.then.effects ?? []) {
    if (x.kind === 'heal' && typeof x.tempHp === 'number') { x.tempHp += amount; hit = true; }
  }
  return hit;
}

// ── Battle Chaplain's Battle Chant: "Whenever an ally hits an enemy that is adjacent to you" ───────────────────────────

/** "Whenever an ally hits an enemy (that is) adjacent to you" (Battle Chant, the Battle Chaplain class feature): an ally's
 *  hit (`allyHits`) whose TARGET stands beside the owner — the adjacency is measured to the creature hit
 *  (`rangeTo: 'target'`), not to the ally that hit it. Null for any other head. */
export function allyHitsAdjacentEnemyHead(text: string): { when: 'allyHits'; who: 'ally'; filter: { adjacent: true; rangeTo: 'target' } } | null {
  if (!/^(?:when|whenever|each time)\s+an\s+ally\s+hits\s+an\s+enemy\s+(?:that\s+is\s+|who\s+is\s+)?adjacent\s+to\s+you\s*[.,]?$/i.test(text.trim())) return null;
  return { when: 'allyHits', who: 'ally', filter: { adjacent: true, rangeTo: 'target' } };
}

/** "… you can mark that enemy. The mark lasts until the end of your next turn." (Battle Chant) — the mark's clock, printed
 *  as a sentence of its own, joins the mark it times (the residual policy had filed it as a restated rule and the mark
 *  was read with no clock at all, so it was noted). */
export function joinMarkDuration(text: string): string {
  return text.replace(/\b(mark (?:that|the|each|this) (?:enemy|creature|target))\.\s+The mark lasts (until the (?:end|start) of (?:your|its|the target's) next turn)\./gi, '$1 $2.');
}

// ── Harrowing Swarm Stalker / Captain: ranged OR melee, chosen at use ─────────────────────────────────────────────────

/** "You can use a power associated with this feat as a ranged power INSTEAD OF a melee power" — an option. The hero setup
 *  converts the seated card to the ranged version; this is the melee version kept beside it ("<Name> (melee)", id
 *  `<id>:melee`), one power between the two (`variantGroup`, set on both) unless the card is an at-will. Call it BEFORE
 *  the card is converted. Null when the card is already a copy. */
export function meleeOptionOf(p: PowerDef): PowerDef | null {
  if (p.id.endsWith(':melee')) return null;
  const melee = structuredClone(p);
  melee.id = `${p.id}:melee`;
  melee.name = `${p.name} (melee)`;
  if (p.usage.kind !== 'atWill') {
    const group = p.variantGroup ?? `variant:${p.id}`;
    p.variantGroup = group;
    melee.variantGroup = group;
  }
  return melee;
}

// ── Dark Menace (Hybrid): "a paladin class OR PARAGON PATH weapon attack" ───────────────────────────────────────────

/** The class word a trigger's `powerClass` carries for "… or paragon path …" until the hero setup binds it to the
 *  character's own path powers (`bindParagonPathClass`); unbound, it matches no power. */
export const PARAGON_PATH_CLASS = '$paragonpath';

/** "Whenever you make a paladin class or paragaon path weapon attack …" (Dark Menace (Hybrid), the prod typo included). */
export function namesParagonPathAttack(sentence: string): boolean {
  return /\bor\s+parag(?:a)?on\s+path\s+(?:weapon\s+|implement\s+)?(?:attack|power)/i.test(sentence);
}

/** Adds the paragon-path class word to a trigger whose head names classes (`filter.powerClass`). */
export function markParagonPathClass(t: TriggerDef): void {
  const f = t.filter;
  if (!f?.powerClass?.length || f.powerClass.includes(PARAGON_PATH_CLASS)) return;
  t.filter = { ...f, powerClass: [...f.powerClass, PARAGON_PATH_CLASS] };
}

/** The hero setup's half: the class word becomes the class names of the character's own paragon path powers. */
export function bindParagonPathClass(triggers: TriggerDef[], pathClasses: ReadonlyArray<string>): number {
  let n = 0;
  for (const t of triggers) {
    const pc = t.filter?.powerClass;
    if (!pc?.includes(PARAGON_PATH_CLASS)) continue;
    t.filter = { ...t.filter, powerClass: [...pc.filter(x => x !== PARAGON_PATH_CLASS), ...pathClasses.map(x => x.toLowerCase())] };
    n += 1;
  }
  return n;
}

// ── Oath of enmity features (a user's avenger, D-RUNS C3): Exposing Oath, Holy Ardor ───────────────────────────────

/** Exposing Oath (feat, Dragon 382): "While a creature is your oath of enmity target, your attacks ignore any resist
 *  radiant or resist necrotic the target has." — the standing flag `designationIgnoresResist:oath:<types>` the damage
 *  intake reads (engine/leaderRules1105.ts `designationIgnoredResist`). Also the quarry / curse spellings. */
export function designationIgnoresResistFlag(text: string): { flag: string; note: string } | null {
  const s = text.replace(/\s+/g, ' ').trim();
  const m = /^while a creature is (?:your|the) (oath of enmity|hunter's quarry|quarry|warlock's curse|curse)(?: target)?(?: \(the creature [^)]*\))?, your attacks ignore (?:any )?((?:resist [a-z]+)(?:(?:,| or| and|, or|, and) (?:resist )?[a-z]+)*)(?: (?:that )?the (?:target|creature) has)?\.?$/i.exec(s);
  if (!m) return null;
  const which = /oath/i.test(m[1]) ? 'oath' : /quarry/i.test(m[1]) ? 'quarry' : 'curse';
  const types = [...new Set((m[2].toLowerCase().match(/\b(acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder)\b/g) ?? []))];
  if (!types.length) return null;
  return { flag: `designationIgnoresResist:${which}:${types.join(',')}`, note: `your attacks ignore resist ${types.join(' and ')} on your ${which === 'oath' ? 'oath of enmity target' : which}` };
}

/** Holy Ardor (Ardent Champion 11): "Whenever you make two attack rolls because of your oath of enmity and hit the target
 *  of your attack, you score a critical hit if both dice have the same roll, except if both rolls are 1." — the flag
 *  `holyArdor` the attack reads where the oath's two dice are rolled (engine/attack.ts). */
export function holyArdorFlag(text: string): boolean {
  const s = text.replace(/\s+/g, ' ').trim();
  return /^whenever you make two attack rolls because of your oath of enmity and hit the target of your attack, you score a critical hit if both dice have the same roll, except if both rolls are 1\.?$/i.test(s);
}

/** The whole-feature readers of this lane, in one place for compileFeature: what the feature compiles to and its lines. */
export function leaderWholeFeature(text: string, label: string): { triggers: TriggerDef[]; features: string[]; automated: string[]; noted?: string[] } | null {
  // The startOfEncounter audit: Lucky Start ("If your initiative is the highest of any combatant's at the start of an
  // encounter, when you make your FIRST ATTACK ROLL of the encounter you can roll twice and use either result") had been
  // read as "roll twice" at the start of the encounter — once the initiative roll answers a roll-twice (0.8.351), that
  // reading would have rolled the INITIATIVE twice. The first-attack reroll is not read: noted.
  if (/^if your initiative is the highest of any combatant's at the start of an encounter, when you make your first attack roll of the encounter you can roll twice and use either result\.?$/i.test(text.replace(/\s+/g, ' ').trim())) {
    return { triggers: [], features: [], automated: [], noted: [`${label}: the first attack roll of the encounter rolled twice when your initiative is the highest — not automated (roll it by hand)`] };
  }
  const so = startOfEncounterFeature(text, label);
  if (so) return { triggers: so.triggers, features: [], automated: so.automated, noted: so.noted };
  const eb = elementalBreachFeature(text, label);
  if (eb) return { triggers: eb.triggers, features: [], automated: eb.notes.automated };
  const ex = designationIgnoresResistFlag(text);
  if (ex) return { triggers: [], features: [ex.flag], automated: [`${label}: ${ex.note}`] };
  if (holyArdorFlag(text)) return { triggers: [], features: ['holyArdor'], automated: [`${label}: when the oath of enmity's two dice show the same number (not 1) and the attack hits, it is a critical hit`] };
  return null;
}

// ── Battle Rapture (Ardent Champion Utility 12, stance) ──────────────────────────────────────────────────────────────

/** "your attacks deal extra damage against <X> equal to 1d10 + 6" → "your attacks deal 1d10 + 6 extra damage against <X>",
 *  the order the stance-modifier grammar reads (the level half has been resolved by the power compiler). */
export function extraDamageEqualToFirst(clause: string): string {
  return clause.replace(/\byour attacks deal extra damage against (.+?) equal to (\d+d\d+(?:\s*\+\s*\d+)?|\d+)(?=\s*[.,;]?\s*$)/i, (_a, x: string, amt: string) => `your attacks deal ${amt} extra damage against ${x}`);
}

/** "when any ally deals damage (not ongoing damage) to your oath of enmity target" (Battle Rapture): the designated
 *  enemy takes damage from one of the owner's allies (`causeIsAlly`), ongoing damage excepted (`notOngoing`). */
export function allyDealsDamageHead(text: string): { when: 'takesDamage'; who: 'enemy'; filter: { designated: 'oath' | 'quarry' | 'curse'; causeIsAlly: true; notOngoing?: true } } | null {
  const m = /^(?:in addition,?\s*)?(?:when|whenever)\s+(?:any|an|one of your)\s+all(?:y|ies)\s+deals?\s+damage\s*(\(?\s*not ongoing damage\s*\)?)?\s+to\s+your\s+(oath of enmity target|quarry|hunter's quarry|cursed enemy)\s*[.,]?$/i.exec(text.trim());
  if (!m) return null;
  const which = /oath/i.test(m[2]) ? 'oath' : /quarry/i.test(m[2]) ? 'quarry' : 'curse';
  return { when: 'takesDamage', who: 'enemy', filter: { designated: which, causeIsAlly: true, ...(m[1] ? { notOngoing: true as const } : {}) } };
}

/** "You roll initiative AND YOU HAVE NO HEALING SURGES" (Phial of the Empty Vessel) — the start of the encounter, gated on
 *  the owner's surges (`filter.ownerIs`); the head reader had dropped the gate and fired it on every hero. */
export function initiativeNoSurgesHead(text: string): { when: 'startOfEncounter'; who: 'self'; filter: { ownerIs: { kind: 'self.resource'; what: 'healingSurges'; max: 0 } } } | null {
  if (!/^(?:when\s+)?you roll initiative and you have no healing surges(?: left| remaining)?\s*[.,]?$/i.test(text.trim())) return null;
  return { when: 'startOfEncounter', who: 'self', filter: { ownerIs: { kind: 'self.resource', what: 'healingSurges', max: 0 } } };
}

/** The startOfEncounter audit's two feature texts read whole:
 *   Blindside (class feature, 29d2df4e-1c31-43ba-8be7-d1073fff416e locally): "If you are hidden from your enemies at the start of an encounter, you gain a +4 bonus
 *     to your first attack roll during the encounter." — the bonus had been given whether or not the owner was hidden.
 *   Sense Threat (racial trait): "When you roll initiative, you can make a Perception check and use its result for your
 *     initiative check. When you do so, allies within 10 squares of you who have a lower initiative than yours gain a +2
 *     racial bonus to their initiative." — the Perception swap is not read, and the allies' +2 hangs on it: noted (now
 *     that start-of-encounter initiative bonuses reach the order, the +2 would have landed on every ally regardless). */
export function startOfEncounterFeature(text: string, label: string): { triggers: TriggerDef[]; automated: string[]; noted: string[] } | null {
  const s = text.replace(/\s+/g, ' ').trim();
  const bs = /^if you are hidden from your enemies at the start of an encounter, you gain a \+(\d+) bonus to your first attack roll during the encounter\.?$/i.exec(s);
  if (bs) {
    const value = parseInt(bs[1], 10);
    return {
      triggers: [{ when: 'startOfEncounter', who: 'self', filter: { whileHidden: true }, actionCost: 'none', auto: true, label, feature: camelKey(label),
        then: { effects: [{ kind: 'modifier', modifier: { source: label, applies: 'attack', type: 'untyped', value }, duration: 'encounter', who: 'self', oneUse: true } as Effect] } }],
      automated: [`${label}: +${value} to your first attack roll of the encounter, only when you are hidden as the fight begins`], noted: [],
    };
  }
  if (/^when you roll initiative, you can make a perception check and use its result for your initiative check\b/i.test(s)) {
    return { triggers: [], automated: [], noted: [`${label}: the Perception check for initiative (and the allies' +2 that comes with it) is not automated — roll it by hand`] };
  }
  return null;
}
