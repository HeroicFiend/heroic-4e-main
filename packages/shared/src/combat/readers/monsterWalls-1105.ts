/**
 * 0.8.351 (lane T-WALLS — owed by U-VERIFY-VTT item 12): a monster's WALL card, read into the same shape the PC grammar
 * gives a wall (`compilePcPower`: the card's `area: wall N within M` and a `zone` effect laid on the squares the use
 * picks; a wall the printed text calls blocking terrain is a blocking `conjure` on those squares instead).
 *
 * Before this reader the monster compiler made a zone only for a card with the Zone keyword or the words "the zone" in
 * its Effect (Harken's Heart Druid's Wall of Thorns). Every other prod wall compiled to nothing on the board:
 *
 *   Azer Fireweaver, Ember Wall ("Area wall 6 within 10"): "The azer conjures a wall of hot embers and thick smoke that
 *       lasts until the end of the azer's next turn. The wall can be up to 6 squares high. The wall is heavily obscured
 *       and blocks line of sight. Any creature that ends its turn in the wall takes 20 fire damage."
 *       → the 20 fire landed AT ONCE as a plain damage line, and the smoke, the sight and the clock were read nowhere.
 *   Vandariel, Blade Barrier ("Area wall 5 within 10", Sustain Minor): "Vandariel conjures a wall of spinning blades that
 *       lasts until the end of her next turn. The wall can be 5 squares long and 2 squares high. The squares it occupies
 *       are difficult terrain. If a creature enters the barrier's space or starts its turn there, it takes 3d6 + 5
 *       damage and ongoing 5 damage (save ends, with a -2 penalty to the saving throw)."  → no effects at all.
 *   Chitine Web Crafter, Wall of Webs (no range line): "The web crafter creates an area wall 6 within 10 squares that
 *       lasts until the end of the encounter or until the wall is destroyed. … The wall is blocking terrain, and it can
 *       be attacked. … The wall has the web crafter's defenses, and each square of the wall has 10 hit points. …"
 *       → a personal power that immobilized one creature.
 *
 * What it reads (one grammar — every sentence it does not read stays a note on the card):
 *   - the wall's extent: the range line's `Area wall N within M`, or the Effect's own "creates an area wall N within M"
 *     when the range line has none (`effectWallArea`);
 *   - the clock: "that lasts until …" in the making sentence (the monster's "her/its/the azer's next turn" is its own
 *     next turn), a Sustain line beating it, the encounter when nothing is printed (the monster zone default);
 *   - a NON-blocking wall → `zone` (shape = the wall): what the zone grammar reads (`parseZoneText`: "blocks line of
 *     sight", "heavily obscured", "difficult terrain", "takes N damage" on entering / starting / ending a turn there),
 *     with the wall's other names said as the zone ("the barrier's space", "the squares it occupies") and an "and
 *     ongoing N damage (save ends[, with a -N penalty to the saving throw])" tail riding the same tick;
 *   - a BLOCKING wall ("the wall is blocking terrain", "creatures cannot enter/move through it") → `conjure` (shape =
 *     the wall, `blocks: 'all'`), attackable when the card says so ("can be attacked", "has the X's defenses", "has N
 *     hit points").
 */
import type { AreaSpec, ConjurationAttackable, Effect, ZoneEffects, DurationShorthand } from '../types.js';
import type { MonsterPower } from '../../monsterTypes.js';
import { durationFrom, parseEffectText, parseZoneText } from '../effectText.js';
import { SPLIT_AFTER_DOT_BANG } from '../../rules/lookbehindFree.js';
import { effectWallPrefix, readWallSentence, wallHeightOf, WALL_SUBJECT } from './monsterWalls-1106.js';

/** "creates an area wall 6 within 10 squares" (Wall of Webs) — the wall's extent printed in the Effect. */
const EFFECT_WALL = /\b(?:creates?|conjures?|makes?)\s+an?\s+area\s+wall\s+(\d+)\s+within\s+(\d+)(?:\s+squares?)?\b/i;
/** The sentence that makes the wall: "<subject> conjures a wall of …", "<subject> creates an area wall 6 within 10 …". */
const MAKES_WALL = /\b(?:conjures?|creates?|makes?|raises?|summons?)\s+(?:an?\s+)?(?:area\s+wall\b|wall\b|(?:[a-z'-]+\s+){0,4}wall\b|barrier\b)/i;
const LASTS = /\b(?:that|which)?\s*(?:lasts?|remains?(?:\s+in\s+place)?|persists?)\s+(until\s+[^.]+?)\s*\.?$/i;
const BLOCKING = /\b(?:is|are)\s+blocking\s+terrain\b|\b(?:creatures|no creature)\s+(?:can't|cannot)\s+(?:enter|move\s+through)\b/i;
const ATTACKABLE = /\bcan\s+be\s+attacked\b|\bcan\s+be\s+targeted\b|\bcan\s+attack\s+the\s+wall\b/i;
const OWNER_DEFENSES = /\b(?:has|uses)\s+(?:the\s+[a-z' -]+?'s|[a-z'-]+'s|its|his|her|their)\s+defenses\b/i;
const HIT_POINTS = /\b(each\s+square\s+of\s+(?:the|this)\s+wall\s+)?(?:has|have)\s+(\d+)\s+hit\s+points\b/i;
const HEIGHT = /^the\s+(?:wall|barrier)\s+(?:can|must)\s+be\s+(?:(?:up\s+to\s+)?\d+\s+squares?\s+(?:long|high|tall|wide)(?:\s+and\s+)?)+\.?$/i;
/** 0.8.353 (T-WALLS2): "The wall blocks movement [and line of sight] [for enemies]" (Baphomet's Abyssal Maze), "The wall
 *  blocks line of sight and prevents movement" (Wall of Sound), "a solid wall of ice … blocks line of sight and line of
 *  effect" (Glacier Wall, Lord Soth's Wall of Ice). Group 1 = only the maker's enemies. */
const BLOCKS_MOVEMENT = /\b(?:wall|barrier|it)\s+(?:blocks\s+movement|(?:[a-z ,]+\s+and\s+)?prevents\s+movement)\b[^.]*?(\bfor\s+(?:enemies|its\s+enemies|his\s+enemies|her\s+enemies))?\.?$|\bsolid\s+wall\b|\bwall\s+of\s+solid\b/i;
/** 0.8.353 (T-WALLS2): the wall stops sight for everyone: "blocks line of sight" — not "does not block line of sight", not
 *  "… for enemies". */
const BLOCKS_SIGHT_ALL = /\bblocks?\b[^.]*\bline\s+of\s+sight\b/i;
/** 0.8.353 (T-WALLS2): "The wall cannot be destroyed or climbed." — it is not attackable. */
const INDESTRUCTIBLE = /\b(?:cannot|can't)\s+be\s+destroyed\b/i;
/** 0.8.353 (T-WALLS2): "Baphomet and his allies can move, see, and attack through the wall without penalty." — the
 *  enemies-only blocking says it. */
const ALLIES_THROUGH_WALL = /\ballies\s+can\s+move\b[^.]*\bthrough\s+the\s+wall\b/i;
/** 0.8.353 (T-WALLS2): any making verb, for a card whose area is already a wall ("conjures a lattice of scalding iron"). */
const MAKES_ANY = /\b(?:conjures?|creates?)\s+(?:an?|the)\s+/i;
/** 0.8.353 (T-WALLS2): "a wall of solid ice", "the solid wall" in the making sentence — a blocking wall. */
const SOLID = /\bsolid\s+wall\b|\bwall\s+of\s+solid\b/i;
/** 0.8.353 (T-WALLS2): ", and a creature that …" / ", and any creature that …" — the second creature's clause. */
const TWO_CREATURES = /,\s+and\s+(?=(?:a|any|each)\s+creature\s+that\b)/i;
/** 0.8.353 (T-WALLS2): a sentence about the squares BESIDE the wall. */
const ADJACENT_TO_WALL = /\b(?:starts?|ends?)\s+(?:its|their)\s+turns?\s+adjacent\s+to\s+(?:the\s+)?(?:wall|barrier)\b/i;
/** 0.8.353 (T-WALLS2): the clock in a sentence of its own ("It lasts until the end of Shantaira next turn."). */
const CLOCK_ALONE = /^(?:it|the\s+(?:wall|barrier))\s+(?:lasts|remains|persists)\s+until\b/i;
const CLOCK_ALONE_HEAD = /^(?:it|the\s+(?:wall|barrier))\s+/i;
/** "… it takes 3d6 + 5 damage and ongoing 5 damage (save ends, with a -2 penalty to the saving throw)." */
const ONGOING_TAIL = /,?\s+and\s+(ongoing\s+\d+\s+(?:[a-z]+\s+)?damage)\s*(?:\(\s*save\s+ends(?:\s*,\s*with\s+an?\s+([+-]?\d+)\s+penalty\s+to\s+(?:the|its|their)\s+saving\s+throws?)?\s*\))?/i;

export interface MonsterWallReading {
  /** The extent the use places (the range line's, or the Effect's own). */
  area: AreaSpec;
  /** The `zone` or `conjure` effect the use makes. */
  effect: Effect;
  /** 0.8.353 (T-WALLS2): what rides with it on the same squares (a sight-blocking zone beside a blocking conjuration). */
  extra?: Effect[];
  /** The sentences the reader could not express (to the card's notes). */
  notes: string[];
}

/** The wall printed in the Effect when the range line gives none ("creates an area wall 6 within 10 squares"). */
export function effectWallArea(p: Pick<MonsterPower, 'effect'>): AreaSpec | null {
  const m = EFFECT_WALL.exec(p.effect ?? '');
  return m ? { kind: 'wall', length: parseInt(m[1], 10), within: parseInt(m[2], 10) } : null;
}

const norm = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** The clock in the making sentence, the monster's own turn words said as the owner's ("your"). */
function clockOf(sentence: string, monsterName: string): DurationShorthand | null {
  const m = LASTS.exec(sentence);
  if (!m) return null;
  // "the end of the azer's next turn", "her next turn", "Vandariel's next turn" — one possessive word (or two) before
  // "next turn", never the whole "end of the …" run.
  const own = m[1]
    .replace(/\s+or\s+until\s+(?:the\s+wall|it)\s+is\s+destroyed\b/i, '')
    .replace(/\b(?:his|her|its|their|the\s+[a-z-]+(?:\s+[a-z-]+)?'s|[A-Z][a-z-]+(?:\s+[A-Z][a-z-]+)?'s)\s+next\s+turn\b/, 'your next turn')
    .replace(new RegExp(`${monsterName.split(/[^A-Za-z]+/).filter(Boolean).join('[^a-z]+')}'s next turn`, 'i'), 'your next turn');
  const d = durationFrom(own);
  return typeof d === 'string' ? d as DurationShorthand : null;
}

/**
 * Read a monster wall card. `area` is what the compiler already made of the range line (with `effectWallArea` folded
 * in). Null when the card is not a wall card, or makes its zone the Zone keyword's way (the compiler's own branch).
 */
export function readMonsterWall(p: MonsterPower, area: AreaSpec, monsterName: string): MonsterWallReading | null {
  if (area.kind !== 'wall' || !p.effect?.trim()) return null;
  // 0.8.353 (T-WALLS2): the range line printed at the head of the Effect ("Wall 8 within 10; …", "within 10; …") is the
  // card's area (the compiler folded it in); it is not a sentence of the wall.
  const text = effectWallPrefix(p, area)?.rest ?? p.effect;
  const sentences = text.split(SPLIT_AFTER_DOT_BANG).map(s => s.trim()).filter(Boolean);
  // 0.8.353 (T-WALLS2): "a wall of fire appears", "the illusory wall occupies 4 contiguous squares" make the wall too.
  const named = sentences.findIndex(s => MAKES_WALL.test(s) || WALL_SUBJECT.test(s));
  // 0.8.353 (T-WALLS2 — Gates of Dis: "Dispater conjures a lattice of scalding iron that lasts until the start of his next
  // turn"): on a card whose area IS a wall, the first sentence that conjures or creates something makes the wall.
  const makes = named >= 0 ? named : sentences.findIndex(s => MAKES_ANY.test(s));
  if (makes < 0 && !sentences.some(s => /^the\s+(?:wall|barrier)\b/i.test(s))) return null;
  const notes: string[] = [];
  const sustain = p.sustainAction === 'minor' ? 'sustainMinor' as const
    : p.sustainAction === 'move' ? 'sustainMove' as const
    : p.sustainAction === 'standard' ? 'sustainStandard' as const : null;
  // 0.8.353 (T-WALLS2): the clock in a sentence of its own ("It lasts until the end of Shantaira next turn.").
  const clockAlone = sentences.findIndex((s, i) => i !== makes && CLOCK_ALONE.test(s));
  const printedClock = (makes >= 0 ? clockOf(sentences[makes], monsterName) : null)
    ?? (clockAlone >= 0 ? clockOf(sentences[clockAlone].replace(CLOCK_ALONE_HEAD, 'that '), monsterName) : null)
    // "The wall can be up to 6 squares high, must be on a solid surface, and lasts until the end of the dao's next turn."
    ?? sentences.reduce<DurationShorthand | null>((found, s, i) => found ?? (i !== makes && i !== clockAlone ? clockOf(s, monsterName) : null), null);
  const duration = sustain ?? printedClock ?? 'encounter';
  // 0.8.353 (T-WALLS2): the wall's height (wallSquares1106.ts — a creature wholly above it is not in it).
  const height = wallHeightOf(sentences);
  // The making sentence is structure (the wall and its clock); anything else it says is read with the rest.
  const rest = sentences.filter((_, i) => i !== makes && i !== clockAlone);
  if (makes >= 0) {
    // "The azer conjures a wall of hot embers and thick smoke" — what the wall is made of is flavour; a clause after a
    // comma is something the wall does, and goes to the grammar below.
    const after = /,\s*(?:and\s+)?(.+)$/.exec(sentences[makes].replace(LASTS, '').trim());
    // 0.8.353 (T-WALLS2 — Wall of Sound: "… filled with swirling, superheated sand"): only a clause that SAYS something
    // (a verb the grammar reads) — a comma inside the description of what the wall is made of is flavour.
    if (after && after[1].trim() && /\b(?:is|are|blocks?|blocking|rendering|takes?|deals?|grants?|provides?)\b/i.test(after[1])) rest.unshift(after[1].trim());
  }
  // 0.8.353 (T-WALLS2 — Wall of Frost: "A creature that starts its turn adjacent to the wall takes 5 cold damage, and a creature
  // that enters the wall or starts its turn there takes 15 cold damage."): two creatures' clauses in one sentence are two.
  const body = rest.filter(s => !HEIGHT.test(s)).flatMap(s => s.split(TWO_CREATURES).map(x => x.trim()).filter(Boolean));
  const solidMade = makes >= 0 && SOLID.test(sentences[makes]);

  if (solidMade || body.some(s => BLOCKING.test(s) || BLOCKS_MOVEMENT.test(s))) {
    let attackable: ConjurationAttackable | null = null;
    let blocks: 'all' | 'enemies' = 'all';
    let indestructible = false;
    const left: string[] = [];
    let sightBlocked = false;
    for (const s of body) {
      let handled = false;
      const said = norm(s).replace(/\.$/, '');
      if (BLOCKING.test(s)) {
        handled = true;
        if (ATTACKABLE.test(s)) attackable ??= { defenses: 'owner' };
      } else if (ATTACKABLE.test(s)) { attackable ??= { defenses: 'owner' }; handled = true; }
      // 0.8.353 (T-WALLS2 — Baphomet's Abyssal Maze: "The wall blocks movement and line of sight for enemies"): a wall that
      // blocks only the maker's enemies. Its sight half is not modelled for one side and stays a note.
      const bm = BLOCKS_MOVEMENT.exec(s);
      const forEnemies = !!bm?.[1];
      if (bm) {
        handled = true;
        if (forEnemies) blocks = 'enemies';
      }
      // 0.8.353 (T-WALLS2 — Glacier Wall, Lord Soth's Wall of Ice, Wall of Sound): a blocking wall that "blocks line of sight"
      // stops sight for everyone — a sight-blocking zone on the same squares rides with the conjuration (a square destroyed
      // leaves both). "… does not block line of sight" (Gates of Dis) and "… for enemies" do not.
      if (BLOCKS_SIGHT_ALL.test(s) && !/\bdoes\s+not\s+block\s+line\s+of\s+sight\b/i.test(s)) {
        handled = true;
        if (forEnemies) notes.push(`${said} — the wall blocks movement for enemies; its sight half is by hand`);
        else sightBlocked = true;
      }
      // Line of effect: the engine's conjured wall blocks movement, not line of effect (a sight-blocking wall stops every
      // attack that needs sight; a close or area attack through it is by hand).
      if (/\bline\s+of\s+effect\b/i.test(s)) { handled = true; notes.push(`${said} — line of effect through the wall is by hand`); }
      if (INDESTRUCTIBLE.test(s)) { indestructible = true; handled = true; }
      if (ALLIES_THROUGH_WALL.test(s)) handled = true;
      if (OWNER_DEFENSES.test(s)) attackable ??= { defenses: 'owner' };
      const hp = HIT_POINTS.exec(s);
      if (hp) attackable = { ...(attackable ?? { defenses: 'owner' }), hp: parseInt(hp[2], 10) };
      // 0.8.353 (T-WALLS2): each square's pool, the wall's vulnerability, what a melee hit on it does (monsterWalls-1106.ts).
      const extra = readWallSentence(s);
      if (extra) {
        handled = true;
        if (extra.perSquareHp != null || extra.vulnerable || extra.onMeleeHit) attackable = { ...(attackable ?? { defenses: 'owner' }) };
        if (attackable) {
        if (extra.perSquareHp != null) { attackable.hp = extra.perSquareHp; attackable.perSquare = true; }
        if (extra.vulnerable) attackable.vulnerable = [...(attackable.vulnerable ?? []), ...extra.vulnerable];
        if (extra.onMeleeHit) attackable.onMeleeHit = [...(attackable.onMeleeHit ?? []), ...extra.onMeleeHit];
        }
        for (const b of extra.byHand ?? []) {
          // "The wall … is immune to damage" (Stonewall Eruption) — it cannot be destroyed.
          if (/immune to damage$/i.test(b)) { indestructible = true; continue; }
          notes.push(`${b} — by hand`);
        }
      }
      if (OWNER_DEFENSES.test(s) || hp) {
        // "The wall has the web crafter's defenses, and each square of the wall has 10 hit points." is read whole.
        handled = true;
      }
      if (!handled) left.push(said);
    }
    notes.push(...left);
    const effect: Effect = {
      kind: 'conjure', label: p.name, shape: area, duration, blocks,
      ...(attackable && !indestructible ? { attackable } : {}),
      ...(height ? { height } : {}),
    };
    const sight: Effect[] = sightBlocked
      ? [{ kind: 'zone', shape: area, effects: { blocksSight: true, wallSight: true, ...(height ? { height } : {}) }, duration: 'encounter', label: p.name }]
      : [];
    return { area, effect, ...(sight.length ? { extra: sight } : {}), notes };
  }

  // A zone: the wall's other names are the zone's.
  let ongoing: Effect | null = null;
  const said: string[] = [];
  for (const s of body) {
    // 0.8.353 (T-WALLS2): "Any creature that starts its turn ADJACENT to the wall takes 5 fire damage" (Fiery Denial, Wall of
    // Frost, Shantaira's Wall of Fire) is about the squares BESIDE the wall, which a zone on the wall's squares does not
    // hold — the zone grammar had folded it into the wall's own start-of-turn damage (a creature in the wall took both,
    // one beside it nothing). It stays a note.
    if (ADJACENT_TO_WALL.test(s)) { notes.push(`${norm(s).replace(/\.$/, '')} — the squares beside the wall are by hand`); continue; }
    let t = s
      .replace(/\bthe\s+squares\s+(?:it|the\s+wall|the\s+barrier)\s+occupies\s+(?:are|is)\b/gi, 'the zone is')
      .replace(/\b(?:the\s+)?(?:wall|barrier)'s\s+(?:space|squares)\b/gi, 'the zone')
      .replace(/\bthe\s+barrier\b/gi, 'the wall')
      // 0.8.353 (T-WALLS2 — Shantaira's Wall of Fire, Fiery Denial): "rendering its space heavily obscured", "If a creature
      // moves into the zone …", "Entering the zone costs 3 extra squares of movement" — said the zone grammar's way.
      .replace(/\brendering\s+its\s+space\b/gi, 'the zone is')
      .replace(/\bmoves\s+into\s+(?:the\s+zone|a\s+square\s+of\s+the\s+wall)\b/gi, 'enters the zone')
      .replace(/^entering\s+(?:the\s+zone|a\s+square\s+(?:occupied\s+by|of)\s+the\s+wall)\s+costs\s+(\d+)\s+extra\s+squares?\s+of\s+movement\.?$/i,
        (_m, n: string) => `Each square within the zone requires ${n} extra square${n === '1' ? '' : 's'} of movement to enter.`);
    const og = ONGOING_TAIL.exec(t);
    const parsed = og ? parseEffectText(`The target takes ${og[1]} (save ends).`, { who: 'effect' } as never).effects.find(e => e.kind === 'ongoing') : undefined;
    if (og && parsed && parsed.kind === 'ongoing') {
      const { who: _who, ...bare } = parsed;
      const pen = og[2] ? parseInt(og[2], 10) : 0;
      ongoing = { ...bare, ...(pen ? { duration: { kind: 'saveEnds', saveBonus: -Math.abs(pen) } } : {}) } as Effect;
      t = t.replace(og[0], '');
    }
    said.push(t);
  }
  const zoneText = said.join(' ');
  const z = parseZoneText(zoneText, { keywords: p.keywords ?? [] });
  notes.push(...z.notAutomated);
  const effects: ZoneEffects = z.effects;
  if (ongoing) {
    let rode = false;
    for (const key of ['onEnter', 'onStartTurn', 'onEndTurn'] as const) {
      const list = effects[key];
      if (list?.some(e => e.kind === 'damage')) { effects[key] = [...list, ongoing]; rode = true; }
    }
    if (!rode) notes.push(`${(ongoing as { amount: number }).amount} ongoing damage from the wall — no tick of the wall to ride`);
  }
  if (!Object.keys(effects).length) return null;
  // 0.8.353 (T-WALLS2): the height from a sentence the zone grammar was not given (a "The wall can be up to N squares high."
  // sentence on its own is structure, filtered above).
  if (height && !effects.height) effects.height = height;
  const effect: Effect = {
    kind: 'zone', shape: area, effects, duration, label: p.name,
    ...(z.endAs ? { endAs: z.endAs } : {}),
  };
  return { area, effect, notes };
}
