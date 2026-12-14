/**
 * 0.8.351 (lane O-CONJ-B — a user's psion, owed from 0.8.348 F-CONJ and 0.8.351 O-CONJ-A): what a conjuration DOES
 * once it stands, read onto the `conjure` effect after F-CONJ's and O-CONJ-A's readers (`refineConjurationBehaviours`,
 * called at the end of `compilePcPower`). Every sentence it reads leaves the card's notes; every one it does not stays a
 * note. The engine side is `engine/conjurationBehaviours.ts`.
 *
 *   "You can see, hear, and use psion powers as if you were in your fragment's space."      (Shaped Consciousness)
 *   "You can see and hear as if you were in your dream form's square …"                    (Manifest Dream Form)
 *       → `seesFrom` — the owner sees from its square;
 *   "Your dream form can flank with your allies, and you gain combat advantage against any target your dream form is
 *    flanking."                                                                               (Manifest Dream Form)
 *       → `flanks`;
 *   "You can make opportunity attacks through each guardian as if you occupied its square." (Guardian Archons)
 *       → `oaThrough`;
 *   "They grant partial cover to you and your allies." / "The conjured guardians grant cover to allies but not enemies."
 *                                                     (Knights of Unyielding Valor, Spellplague Guardians) → `coverFor`;
 *   "… the spirit disappears, and you take damage equal to 5 + one-half your level."          (Call Spirit Companion)
 *   "If the prism drops to 0 hit points, it is destroyed and you are dazed until the end of your next turn."
 *                                                                                            (Intellect Prism)
 *       → `onDestroyed` (the owner's effects when an attack destroys it);
 *   "It has a +4 bonus to all defenses and hit points equal to your healing surge value."    (Intellect Prism)
 *   "It has resist 20 to all damage and 1 hit point."                                         (Call Forth the Seven Keys)
 *       → `attackable.defenseBonus` / `hpFrom` / `hp` / `resistAll`;
 *   "While a tentacle persists, you can use the secondary power through it."                 (Tentacles of Cryonax)
 *       → `originFor { powerName: '<card> Secondary Power', required }`;
 *   "Sustain Minor: Roll a d6. On a 1, remove one tentacle. On a 6, add one tentacle to an unoccupied square within 10
 *    squares of you. …"                                                                       (Tentacles of Cryonax)
 *       → `sustainRoll`;
 *   "You can expend a keybearer as a free action during your turn to gain one of the following benefits. You can gain
 *    each benefit only once for each use of this power. * … * …"                              (Call Forth the Seven Keys)
 *       → `expend` — the benefits become a menu (they had compiled as effects of the use itself: all seven at once);
 *   Hit (Augment 1): "As above, and one target is pulled 1 square toward the center of the burst." (Static Mote Attack)
 *       → the pull rides ONE creature hit (`forcedMove.oneTarget`);
 *   Effect (Augment 1): "… when the void shard is conjured, it uses the Void Shard Attack power as a free action, with the
 *    range Close burst 3."                                                                     (Void Shard)
 *       → the tier's attack is a close burst 3 made from the conjured square (`area.origin: 'conjuration'`).
 */
import type { AreaSpec, Effect, PowerDef } from '../types.js';
import type { PcPowerInput } from '../compilePcPower.js';
import { applyLevelScaling, parseEffectText } from '../effectText.js';
import { noLongerConditionsBullet } from './conjurationLeftovers-1106.js';

type Conjure = Extract<Effect, { kind: 'conjure' }>;

const SEES = /\byou\s+can\s+see(?:,\s*hear,?|\s+and\s+hear)?(?:\s+and\s+use\s+[a-z]+\s+powers)?\s+as\s+if\s+you\s+were\s+in\s+(?:your|its|the)\s+[a-z' -]+?(?:'s)?\s+(?:space|square)\b/i;
/** The note F-CONJ left for it — a fragment of the sentence ("You can see, hear") or the whole clause. */
const SEES_NOTE = /^\s*you\s+can\s+see(?:,\s*hear|\s+and\s+hear)?\b/i;
const FLANKS = /\b(?:your|the|its)\s+[a-z' -]+?\s+can\s+flank\s+with\s+your\s+allies\b/i;
const FLANK_NOTE = /\bcan flank with your allies\b|\bcombat advantage against any target your [a-z' -]+? is flanking\b/i;
const OA_THROUGH = /\byou\s+can\s+make\s+opportunity\s+attacks\s+through\s+(?:each|the|your|a)\s+[a-z' -]+?\s+as\s+if\s+you\s+occupied\s+its\s+(?:square|space)\b/i;
const COVER = /\b(?:they|it|the\s+(?:conjured\s+)?[a-z' -]+?)\s+grants?\s+(?:partial\s+)?cover\s+to\s+(?:you\s+and\s+your\s+allies|your\s+allies|allies)(?:\s+but\s+not\s+(?:to\s+)?enemies)?\b/i;
const DISAPPEAR_DAMAGE = /\bdisappears,?\s+and\s+you\s+take\s+damage\s+equal\s+to\s+(\d+)(\s*\+\s*one-half\s+your\s+level)?\b/i;
/** "Otherwise, the spirit is unaffected by the attack." — the threshold already says so. */
const OTHERWISE_UNAFFECTED = /^\s*otherwise,?\s+the\s+[a-z' -]+?\s+is\s+unaffected\s+by\s+the\s+attack\b/i;
const DROPS_DAZED = /\bif\s+the\s+[a-z' -]+?\s+drops\s+to\s+0\s+hit\s+points,\s+it\s+is\s+destroyed\s+and\s+you\s+are\s+(dazed|stunned|weakened|slowed|immobilized)\s+until\s+the\s+end\s+of\s+your\s+next\s+turn\b/i;
const DEFENSE_HP = /\bit\s+has\s+a\s+\+(\d+)\s+bonus\s+to\s+all\s+defenses(?:\s+and\s+hit\s+points\s+equal\s+to\s+your\s+(?:healing\s+)?surge\s+value)?\b/i;
const SURGE_HP = /\bhit\s+points\s+equal\s+to\s+your\s+(?:healing\s+)?surge\s+value\b/i;
const RESIST_HP = /\b(?:it|each\s+[a-z' -]+?)\s+has\s+resist\s+(\d+)\s+to\s+all\s+damage\s+and\s+(\d+)\s+hit\s+points?\b/i;
const REDUCED_DESTROYED = /^\s*when\s+reduced\s+to\s+0\s+hit\s+points,?\s+it\s+is\s+destroyed\b/i;
const THROUGH_SECONDARY = /\bwhile\s+an?\s+([a-z' -]+?)\s+persists,\s+you\s+can\s+use\s+the\s+secondary\s+power\s+through\s+it\b/i;
const SUSTAIN_ROLL = /\broll\s+a\s+d(\d+)\.\s+on\s+an?\s+(\d+),\s+remove\s+one\s+[a-z' -]+?\.\s+on\s+an?\s+(\d+),\s+add\s+one\s+[a-z' -]+?\s+to\s+an\s+unoccupied\s+square\s+within\s+(\d+)\s+squares\s+of\s+you\b/i;
const EXPEND = /\byou\s+can\s+expend\s+an?\s+([a-z' -]+?)\s+as\s+a\s+free\s+action\s+during\s+your\s+turn\s+to\s+gain\s+one\s+of\s+the\s+following\s+benefits\b/i;
const EXPEND_NOTE = /\bexpend\s+an?\s+[a-z' -]+?\s+as\s+a\s+free\s+action\b|\byou\s+can\s+gain\s+each\s+benefit\s+only\s+once\b|\bno longer dazed, dominated\b|^\s*stunned\s*$/i;
const ONE_TARGET = /\bone\s+target\s+is\s+(pulled|pushed|slid)\b/i;
const TOWARD_CENTER = /\btoward\s+the\s+center\s+of\s+the\s+burst\b/i;
const CONJURED_USES = /\bwhen\s+the\s+[a-z' -]+?\s+is\s+conjured,\s+it\s+uses\s+the\s+[A-Za-z' -]+?\s+power\s+as\s+a\s+free\s+action,\s+with\s+the\s+range\s+close\s+burst\s+(\d+)\b/i;

function conjuresOf(def: PowerDef): Conjure[] {
  return [...(def.before ?? []), ...def.effect].filter((e): e is Conjure => e.kind === 'conjure');
}

function dropNotes(def: PowerDef, notes: string[], covered: (n: string) => boolean): void {
  for (let i = notes.length - 1; i >= 0; i--) if (covered(notes[i])) notes.splice(i, 1);
  if (def.notAutomated) {
    def.notAutomated = def.notAutomated.filter(n => !covered(n));
    if (!def.notAutomated.length) delete def.notAutomated;
  }
}

/** The "* …" bullets of a benefit list, after the sentence that opens it. */
function bulletsAfter(text: string, head: RegExp): string[] {
  const m = head.exec(text);
  if (!m) return [];
  const tail = text.slice(m.index + m[0].length);
  return tail.split(/\s*\*\s*/).slice(1).map(s => s.trim()).filter(Boolean);
}

/** A within-N subject measured from the conjuration ("each ally within 3 squares of the keybearer"). */
function anchorOnConjuration(effects: Effect[]): Effect[] {
  return effects.map(e => {
    const who = (e as { who?: string }).who;
    if (!who || !/Within\d+$/.test(who)) return e;
    return { ...e, who: `${who}OfConjuration` } as Effect;
  });
}

/** Mutates `def` and `notes` (the compile's notAutomated list). */
export function refineConjurationBehaviours(
  def: PowerDef,
  notes: string[],
  p: Pick<PcPowerInput, 'effectLine' | 'sustainLine' | 'name'>,
  ctx: { level: number },
): void {
  refineAugmentTiers(def, notes);
  const conjures = conjuresOf(def);
  if (conjures.length !== 1) return;
  const cj = conjures[0];
  const text = (p.effectLine ?? '').replace(/\s+/g, ' ');
  const halfLevel = Math.floor((ctx.level ?? 1) / 2);

  if (SEES.test(text)) {
    cj.seesFrom = true;
    dropNotes(def, notes, n => SEES_NOTE.test(n) || SEES.test(n));
  }
  if (FLANKS.test(text)) {
    cj.flanks = true;
    dropNotes(def, notes, n => FLANK_NOTE.test(n));
  }
  if (OA_THROUGH.test(text)) {
    cj.oaThrough = true;
    dropNotes(def, notes, n => OA_THROUGH.test(n));
  }
  if (COVER.test(text)) {
    cj.coverFor = 'allies';
    dropNotes(def, notes, n => COVER.test(n));
  }
  // The knights "can't attack or be attacked or damaged" — the engine's default for a conjuration (no `attackable`).
  if (!cj.attackable) dropNotes(def, notes, n => /^\s*the\s+[a-z' -]+?\s+can't\s+attack\s+or\s+be\s+attacked(?:\s+or\s+damaged)?\s*$/i.test(n));

  const onDestroyed: Effect[] = [];
  const dd = DISAPPEAR_DAMAGE.exec(text);
  if (dd && cj.attackable) {
    onDestroyed.push({ kind: 'damage', who: 'self', damage: { flat: parseInt(dd[1], 10) + (dd[2] ? halfLevel : 0), type: [], auto: true } });
    dropNotes(def, notes, n => DISAPPEAR_DAMAGE.test(n) || OTHERWISE_UNAFFECTED.test(n));
  }
  if (cj.attackable && cj.attackable.threshold != null) dropNotes(def, notes, n => OTHERWISE_UNAFFECTED.test(n));
  const dz = DROPS_DAZED.exec(text);
  if (dz && cj.attackable) {
    onDestroyed.push({ kind: 'condition', condition: dz[1].toLowerCase() as 'dazed', duration: 'eont', who: 'self' } as Effect);
    dropNotes(def, notes, n => DROPS_DAZED.test(n));
  }
  if (onDestroyed.length) cj.onDestroyed = onDestroyed;

  const dh = DEFENSE_HP.exec(text);
  if (dh && cj.attackable) {
    cj.attackable.defenseBonus = parseInt(dh[1], 10);
    if (SURGE_HP.test(dh[0])) cj.attackable.hpFrom = 'surgeValue';
    dropNotes(def, notes, n => DEFENSE_HP.test(n));
  }
  const rh = RESIST_HP.exec(text);
  if (rh && cj.attackable) {
    cj.attackable.resistAll = parseInt(rh[1], 10);
    cj.attackable.hp = parseInt(rh[2], 10);
    dropNotes(def, notes, n => RESIST_HP.test(n) || REDUCED_DESTROYED.test(n));
  }

  const through = THROUGH_SECONDARY.exec(text);
  if (through) {
    cj.originFor = { powerName: `${p.name} Secondary Power`, required: true, label: through[1].trim().toLowerCase() };
    dropNotes(def, notes, n => THROUGH_SECONDARY.test(n));
  }

  const sr = SUSTAIN_ROLL.exec((p.sustainLine ?? '').replace(/\s+/g, ' '));
  if (sr) {
    cj.sustainRoll = { die: parseInt(sr[1], 10), removeOn: [parseInt(sr[2], 10)], addOn: [parseInt(sr[3], 10)], addRange: parseInt(sr[4], 10) };
    dropNotes(def, notes, n => /^Sustain:.*\broll\s+a\s+d\d+\b/i.test(n));
  }

  const ex = EXPEND.exec(text);
  if (ex) {
    const benefits: NonNullable<Conjure['expend']>['benefits'] = [];
    const unread: string[] = [];
    for (const bullet of bulletsAfter(text, EXPEND)) {
      // 0.8.353 (O-CONJ-D): "You and each ally who can see you or the keybearer are no longer dazed, dominated, or stunned."
      const noLonger = noLongerConditionsBullet(bullet);
      if (noLonger) { benefits.push({ label: bullet.replace(/\.$/, ''), effects: noLonger }); continue; }
      const parsed = parseEffectText(applyLevelScaling(bullet, ctx.level), { who: 'effect', sourceLabel: def.name });
      // A benefit the grammar cannot read is still on the menu (the keybearer is spent, the benefit taken) — by hand.
      if (!parsed.effects.length || parsed.notAutomated.length) unread.push(`${def.name}: the benefit "${bullet.replace(/\.$/, '')}" is by hand`);
      benefits.push({ label: bullet.replace(/\.$/, ''), effects: anchorOnConjuration(parsed.effects) });
    }
    if (benefits.length) {
      cj.expend = { action: 'free', ownTurn: true, benefits };
      // The bullets had compiled as effects OF THE USE (every benefit at once, the moment the keys were called): they are
      // the menu's now, and the use itself only conjures.
      def.effect = def.effect.filter(e => e === cj);
      if (def.before) def.before = def.before.filter(e => e.kind === 'conjure');
      if (def.targets && def.targets.count === 'each') def.targets = { ...def.targets, count: 0 };
      // A bullet the grammar could not read stays its own note.
      dropNotes(def, notes, n => EXPEND_NOTE.test(n));
      for (const n of unread) { notes.push(n); def.notAutomated = [...(def.notAutomated ?? []), n]; }
    }
  }

  // A card that conjures SEVERAL things but prints no range (prod's Knights of Unyielding Valor: its range field holds the
  // move line) stands them as one conjuration beside its caster — said, not silent.
  const several = /\byou\s+conjure\s+(two|three|four|five|six|seven|eight|nine|ten)\s+([a-z' -]+?)(?:,|\s+(?:each|in|that|who)\b)/i.exec(text);
  if (several && !cj.count && !cj.placement) {
    const n = `${def.name}: the card prints no range for its ${several[1].toLowerCase()} ${several[2].trim()} — they stand as one conjuration beside you; place them by hand`;
    notes.push(n); def.notAutomated = [...(def.notAutomated ?? []), n];
  }

  // "Move Action: You move each guardian up to 3 squares." (Guardian Archons' command line) — one move action moves each
  // conjuration of the use (the engine's group move).
  const moveNote = new RegExp(String.raw`^\s*(?:[^:]+:\s*)?move action:\s*you move each\s+[a-z' -]+?\s+up to\s+(\d+)\s+squares?\.?\s*$`, 'i');
  const mv = notes.map(n => moveNote.exec(n)).find(Boolean);
  if (mv && !cj.move) {
    cj.move = { squares: parseInt(mv[1], 10), cost: 'move' };
    dropNotes(def, notes, n => moveNote.test(n));
  }
}

/** The augment tiers' own conjuration sentences (Static Mote Attack's one pulled target, Void Shard's immediate burst). */
function refineAugmentTiers(def: PowerDef, notes: string[]): void {
  const lines: Array<{ hit?: Effect[]; text?: { hit?: string; effect?: string } }> = [{ hit: def.hit, text: def.text }, ...(def.augments ?? [])];
  for (const tier of lines) {
    if (!tier.hit?.length || !ONE_TARGET.test(tier.text?.hit ?? '')) continue;
    for (const e of tier.hit) if (e.kind === 'forcedMove') e.oneTarget = true;
    // "toward the center of the burst": a close burst's forced move is measured from the burst's own square (the
    // caster's, or the square a conjuration occupied when it fires from there) — the pull already goes that way.
    if (def.area.kind === 'closeBurst' && TOWARD_CENTER.test(tier.text?.hit ?? '')) {
      const covered = (n: string): boolean => /^augment \d+:\s*toward the center of the burst\s*$/i.test(n) || /^\s*toward the center of the burst\s*$/i.test(n);
      dropNotes(def, notes, covered);
      for (const t of def.augments ?? []) if (t.notAutomated) { t.notAutomated = t.notAutomated.filter(n => !covered(n)); if (!t.notAutomated.length) delete t.notAutomated; }
    }
  }
  // A tier's own conjuration is the card's ("As above, and …"): it keeps the card's label, not "<card> (Augment N)".
  const base = def.effect.find((e): e is Conjure => e.kind === 'conjure');
  for (const tier of def.augments ?? []) for (const e of tier.effect ?? []) if (e.kind === 'conjure' && base && e.label !== base.label && e.label.startsWith(`${def.name} (Augment`)) e.label = base.label;
  for (const tier of def.augments ?? []) {
    const m = CONJURED_USES.exec(tier.text?.effect ?? '');
    if (!m) continue;
    const effects = tier.effect ?? def.effect;
    if (!effects.some(e => e.kind === 'conjure')) continue;
    const area: AreaSpec = { kind: 'closeBurst', size: parseInt(m[1], 10), origin: 'conjuration' };
    tier.area = area;
    if (tier.attack) tier.attack = { ...tier.attack, kind: 'close' };
    // The conjuring comes first ("when the void shard is conjured, it uses …"): the attack is made from where it stands.
    tier.before = effects.filter(e => e.kind === 'conjure');
    tier.effect = effects.filter(e => e.kind !== 'conjure');
  }
}
