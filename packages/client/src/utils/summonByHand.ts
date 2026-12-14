/**
 * 0.8.367 (lane S): the Summoning keyword at a BY-HAND campaign table. Using a summoning power (Obedient Servant,
 * Summon Fire Warrior, Call of the Beast's spirits…) offers "Place the summoned creature": a token for the creature, on
 * the map in view, owned by the summoner's player, with the summoning rules' numbers filled in from the summoner —
 *   - "The summoned creature's maximum hit points equal the summoner's bloodied value."
 *   - "The summoned creature's defenses equal the summoner's, not including any temporary bonuses or penalties."
 *   - its name, size and speed from the card ("You create a Medium obedient servant…", "The servant has speed 6").
 * Nothing else is enforced: the player drags it where it appears, the table plays its commands, and the DM may move,
 * edit or remove it. It leaves the map when the fight ends (VttPage) or when its player dismisses it.
 *
 * The card's sentence is read by the engine's own reader (shared/combat/effectText parseSummonText), gated — as the
 * compiler gates it — on the Summoning keyword.
 */
import { parseSummonText, summonShownName } from '@heroic4e/shared/combat/effectText.js';
import { createDefaultMonster } from '@heroic4e/shared';
import type { Monster } from '@heroic4e/shared';
import { CREATURE_SIZE_CELLS, type CreatureSize, type MapToken } from '../engine/types.js';

export interface SummonOffer {
  /** The creature as the card names it ("obedient servant"). */
  label: string;
  /** In the card's capitalisation, for the token ("Obedient Servant", "Angel of Light"). */
  name: string;
  size: CreatureSize;
  speed: number | null;
  /** "You summon three Medium mind weirds" — one token each. */
  count: number;
  /** "Ranged 5": the squares from the summoner it may appear within ("in an unoccupied square within range"); null when
   *  the card prints no range (it is then put as near the summoner as there is room). */
  range: number | null;
  /** The card's defense bonuses ("It has a +4 bonus to AC and a +2 bonus to its other defenses"). */
  defenseBonus: Partial<Record<'ac' | 'fort' | 'ref' | 'will', number>>;
}

const SIZES: readonly CreatureSize[] = ['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'];

function keywordList(k: string[] | string | null | undefined): string[] {
  if (!k) return [];
  return (Array.isArray(k) ? k : k.split(/[,;]/)).map(x => x.trim().toLowerCase()).filter(Boolean);
}

/** What the card summons, or null for a card that is not a summoning power (no Summoning keyword, or no creature). */
export function summonOfferFrom(power: { name: string; keywords?: string[] | string | null; range?: string | null }, fields: Record<string, string> | null | undefined): SummonOffer | null {
  const f = fields ?? {};
  const kws = [...keywordList(power.keywords), ...keywordList(f.Keywords ?? f[' Keywords'])];
  if (!kws.includes('summoning')) return null;
  const effect = f.Effect ?? f[' Effect'] ?? Object.entries(f).find(([k]) => /^\s*effect\b/i.test(k))?.[1] ?? '';
  const st = parseSummonText(effect, { name: power.name });
  if (!st) return null;
  const label = st.label && st.label !== 'summoned creature' ? st.label : power.name;
  const name = label === power.name ? power.name : summonShownName(label, power.name);
  const size = (SIZES as readonly string[]).includes(st.size ?? '') ? st.size as CreatureSize : 'medium';
  const rangeLine = f['Attack Type'] ?? f[' Attack Type'] ?? power.range ?? '';
  const rm = /\branged\s+(\d+)/i.exec(rangeLine) ?? /\b(?:melee|touch)\b/i.exec(rangeLine);
  const range = rm ? (rm[1] ? parseInt(rm[1], 10) : 1) : null;
  return { label, name, size, speed: st.speed ?? null, count: Math.max(1, Math.min(6, st.count || 1)), range, defenseBonus: { ...st.defenseBonus } };
}

export interface SummonerStats {
  /** The summoner's maximum hit points (bloodied value = half, rounded down). */
  maxHp: number | null;
  /** The summoner's printed defenses (not counting temporary bonuses). */
  defenses: { ac: number; fortitude: number; reflex: number; will: number } | null;
  level: number | null;
}

/** The squares nearest the summoner's token (north-west round the clock, ring by ring), that nothing stands on, up to
 *  `want` of them, none farther than `within` squares from the summoner (the card's range). Fewer come back when the
 *  range has no more room — the caller says so. */
export function freeSquaresBeside(owner: Pick<MapToken, 'x' | 'y' | 'size'>, size: CreatureSize, taken: ReadonlyArray<Pick<MapToken, 'x' | 'y' | 'size'>>, bounds: { width: number; height: number }, want = 1, within = 6): Array<{ x: number; y: number }> {
  const span = CREATURE_SIZE_CELLS[owner.size] ?? 1;
  const mine = Math.max(1, CREATURE_SIZE_CELLS[size] ?? 1);
  const cells = new Set<string>();
  for (const t of taken) {
    const n = Math.max(1, CREATURE_SIZE_CELLS[t.size] ?? 1);
    for (let dx = 0; dx < n; dx++) for (let dy = 0; dy < n; dy++) cells.add(`${t.x + dx},${t.y + dy}`);
  }
  const fits = (x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x + mine > bounds.width || y + mine > bounds.height) return false;
    for (let dx = 0; dx < mine; dx++) for (let dy = 0; dy < mine; dy++) if (cells.has(`${x + dx},${y + dy}`)) return false;
    return true;
  };
  const out: Array<{ x: number; y: number }> = [];
  for (let ring = 1; ring <= Math.max(1, within) && out.length < want; ring++) {
    for (let y = owner.y - ring - mine + 1; y <= owner.y + span + ring - 1 && out.length < want; y++) {
      for (let x = owner.x - ring - mine + 1; x <= owner.x + span + ring - 1 && out.length < want; x++) {
        const onRing = x === owner.x - ring - mine + 1 || x === owner.x + span + ring - 1 || y === owner.y - ring - mine + 1 || y === owner.y + span + ring - 1;
        if (!onRing || !fits(x, y)) continue;
        out.push({ x, y });
        for (let dx = 0; dx < mine; dx++) for (let dy = 0; dy < mine; dy++) cells.add(`${x + dx},${y + dy}`);
      }
    }
  }
  return out;
}

/** The token for one summoned creature. `monsterData` carries the summoning rules' numbers as a stat block, so the
 *  table's hit comparison reads its defenses like any creature's (VttPage tokenPrintedDefenses). */
export function summonedTokenFor(offer: SummonOffer, o: {
  id: string; summoner: Pick<MapToken, 'id' | 'name' | 'elevation'>; ownerUid: string; stats: SummonerStats;
  cell: { x: number; y: number }; floor: number; createdBy: string;
}): MapToken {
  const bloodied = o.stats.maxHp != null && o.stats.maxHp > 0 ? Math.floor(o.stats.maxHp / 2) : null;
  const d = o.stats.defenses;
  const b = offer.defenseBonus;
  const monster: Monster | null = d ? {
    ...(createDefaultMonster(o.createdBy) as Monster),
    id: o.id, name: offer.name, level: o.stats.level ?? 1, size: offer.size,
    hp: bloodied ?? 1, bloodiedValue: bloodied != null ? Math.floor(bloodied / 2) : 0,
    ac: d.ac + (b.ac ?? 0), fortitude: d.fortitude + (b.fort ?? 0), reflex: d.reflex + (b.ref ?? 0), will: d.will + (b.will ?? 0),
    speed: offer.speed ?? 6, initiative: 0, actionPoints: 0, savingThrows: 0, perception: 0, xp: 0,
    description: `Summoned by ${o.summoner.name}: hit points equal to ${o.summoner.name}'s bloodied value, defenses equal to theirs (no temporary bonuses). No healing surges; it acts when ${o.summoner.name} commands it.`,
  } : null;
  return {
    id: o.id, name: offer.name, x: o.cell.x, y: o.cell.y, size: offer.size,
    color: 0x3f8f5f, initials: offer.name.charAt(0).toUpperCase(), statusEffects: [],
    elevation: o.summoner.elevation ?? 0, hidden: false, ownerId: o.ownerUid,
    visionRange: 0, isPlayerControlled: true, alignment: 'ally',
    ...(bloodied != null ? { currentHp: bloodied, maxHp: bloodied } : {}),
    encounterLabel: `Summoned by ${o.summoner.name}`,
    floor: o.floor,
    monsterData: monster ? JSON.stringify(monster) : null,
    summonOf: o.summoner.id,
  };
}

/** The tokens a fight's end takes off the map: every by-hand summon (the DM's tab), or the viewer's own. */
export function summonTokensToClear(tokens: readonly MapToken[], viewer: { uid: string | null; runsTable: boolean }): MapToken[] {
  return tokens.filter(t => !!t.summonOf && (viewer.runsTable || (!!viewer.uid && t.ownerId === viewer.uid)));
}
