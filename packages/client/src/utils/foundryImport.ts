/**
 * Foundry VTT world import (Campaign Migration Kit phase 1, BETA).
 *
 * Intake: the JSON produced by our export macro (docs/foundry-export-
 * macro.md) run inside a user's Foundry world — never the on-disk
 * LevelDB. Targets the dnd4e system (EndlesNights/dnd4eBeta); tested
 * against made-up documents in that system's shape (tests/data/foundry —
 * an NPC, a player character and a hazard) and, where the private copy
 * carries them, real documents from its compendium packs.
 *
 * FAITHFULNESS RULE (Masterplan importer's, kept): NPC documents carry
 * RESOLVED numbers (defences, attack.formula "7") — those import
 * verbatim as overrides. PC actors are skipped for building (Foundry
 * carries no build provenance) and counted honestly.
 *
 * WHERE THE NUMBERS ARE (0.8.369). The system keeps most sheet numbers as
 * an object with a typed `base` and a worked-out `value`. A plain NPC
 * sheet shows `base`; an NPC with "advanced calculations" on shows what
 * the sheet works out, and only some of those results are saved in the
 * file. Speed is movement.base.{base,value}; a skill's total is never
 * saved (it is `base` on a plain sheet, and half level + ability modifier
 * + `training` + `base` on an advanced one); passive Perception is not
 * saved either. Before 0.8.369 speed and Perception were read as bare
 * numbers and so always came in as 6 and +0.
 *
 * Beta scope: NPCs → Monster statblocks, journals → campaign-wiki
 * drafts, scenes → map shells (walls/doors/lights; background images are
 * file paths inside the user's Foundry data folder, so maps arrive
 * imageless with a warning — re-attach the art or import the original
 * UVTT). Per-entry errors collect, never abort.
 */
import type { Monster, MonsterPower, MonsterRole } from '../../../shared/src/monsterTypes.js';
import type { WallSegment, DoorSegment, LightSource } from '../engine/types.js';
import { htmlToWiki, type JournalDraft } from './masterplanImportV2.js';
import { calculateXP } from '../engine/monsterMath.js';

const num = (v: unknown, d = 0): number => (typeof v === 'number' && isFinite(v) ? v : d);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const finite = (v: unknown): number | undefined => (typeof v === 'number' && isFinite(v) ? v : undefined);

type Dict = Record<string, any>;

export function isFoundryExport(json: unknown): boolean {
  const j = json as Dict | null;
  return !!j && j.format === 'heroic4e-foundry-export' && Array.isArray(j.actors);
}

// ── NPC → Monster ───────────────────────────────────────────────────────────

const ROLE_SET = new Set(['artillery', 'brute', 'controller', 'lurker', 'skirmisher', 'soldier']);
const GROUP_SET = new Set(['standard', 'elite', 'solo', 'minion']);
const SIZE_MAP: Record<string, string> = {
  tiny: 'tiny', sm: 'small', small: 'small', med: 'medium', medium: 'medium',
  lg: 'large', large: 'large', huge: 'huge', grg: 'gargantuan', gargantuan: 'gargantuan',
};
const ACTION_MAP: Record<string, MonsterPower['actionType']> = {
  standard: 'standard', move: 'move', minor: 'minor', free: 'free',
  reaction: 'triggered', interrupt: 'triggered', opportunity: 'triggered', none: 'trait',
};
const DEF_MAP: Record<string, MonsterPower['defense']> = {
  ac: 'AC', fort: 'Fortitude', ref: 'Reflex', wil: 'Will',
};

function mapPower(item: Dict, i: number): MonsterPower {
  const s: Dict = item.system ?? {};
  const useType = str(s.useType).toLowerCase();
  const recharge = str(s.rechargeRoll);
  const rechargeNum = /([2-6])/.exec(recharge)?.[1];
  const attack: Dict = s.attack ?? {};
  const hit: Dict = s.hit ?? {};
  const flatAttack = /^\s*\d+\s*$/.test(str(attack.formula)) ? parseInt(attack.formula, 10) : undefined;
  const rangeText = str(s.rangeText) || str(s.rangeTextShort);
  const attackType = /melee/i.test(rangeText) ? 'melee' as const
    : /ranged/i.test(rangeText) ? 'ranged' as const
    : /close/i.test(rangeText) ? 'close' as const
    : /area/i.test(rangeText) ? 'area' as const : undefined;
  const keywords = (Array.isArray(s.keyWords) ? s.keyWords : [])
    .map((k: unknown) => str(k)).filter(Boolean);
  return {
    id: `fv-${i}-${Math.random().toString(36).slice(2, 8)}`,
    name: str(item.name) || `Power ${i + 1}`,
    actionType: ACTION_MAP[str(s.actionType).toLowerCase()] ?? 'standard',
    usage: rechargeNum ? 'recharge' : useType === 'atwill' ? 'at-will' : 'encounter',
    ...(rechargeNum ? { rechargeValue: Number(rechargeNum) } : {}),
    keywords,
    ...(attackType ? { attackType } : {}),
    ...(rangeText ? { range: rangeText } : {}),
    ...(str(s.target) ? { targets: str(s.target) } : {}),
    ...(attack.isAttack && flatAttack !== undefined
      ? { attackBonus: flatAttack, defense: DEF_MAP[str(attack.def).toLowerCase()] ?? 'AC' }
      : {}),
    ...(str(hit.formula) ? { hitDamage: str(hit.formula) } : {}),
    ...(str(hit.detail) && str(hit.detail) !== str(hit.formula) ? { hitEffect: str(hit.detail) } : {}),
    ...(str(s.effect?.detail) ? { effect: str(s.effect.detail) } : {}),
    ...(str(s.trigger) ? { triggerCondition: str(s.trigger) } : {}),
    ...(attack.isBasic ? { isBasicAttack: true } : {}),
    sortOrder: i,
  };
}

/**
 * A sheet number kept as { value, base } (or, in older files, as a bare number). `base` is what was typed on a plain
 * NPC sheet; `value` is what the sheet worked out, saved in the file for an NPC with advanced calculations and often
 * still at its default otherwise. The sheet's own mode says which to trust first; one that is still at the default
 * gives way to one that is not.
 */
export function sheetNumber(o: unknown, advanced: boolean, schemaDefault: number, fallback: number): number {
  if (typeof o === 'number') return finite(o) ?? fallback;
  const d = (o ?? {}) as Dict;
  const value = finite(d.value);
  const base = finite(d.base);
  const [first, second] = advanced ? [value, base] : [base, value];
  if (first !== undefined && first !== schemaDefault) return first;
  if (second !== undefined && second !== schemaDefault) return second;
  return first ?? second ?? fallback;
}

/** Walking speed: the typed movement.base.base, unless it is still the default 6 and the file holds a worked-out
 *  speed; a bare number in older files. An immobile creature's typed 0 is kept. */
export function speedOf(movement: unknown): number {
  const mv = (movement ?? {}) as Dict;
  if (typeof mv.base === 'number') return finite(mv.base) ?? 6;
  const typed = finite(mv.base?.base);
  const worked = finite(mv.base?.value);
  const walk = finite(mv.walk?.value);
  if (worked !== undefined && worked > 0 && (typed === undefined || typed === 6)) return worked;
  if (typed !== undefined) return typed;
  if (walk !== undefined && walk > 0) return walk;
  return 6;
}

const SKILL_NAMES: Record<string, string> = {
  acr: 'acrobatics', arc: 'arcana', ath: 'athletics', blu: 'bluff', dip: 'diplomacy',
  dun: 'dungeoneering', end: 'endurance', hea: 'heal', his: 'history', ins: 'insight',
  itm: 'intimidate', nat: 'nature', prc: 'perception', rel: 'religion', stl: 'stealth', ste: 'stealth',
  stw: 'streetwise', thi: 'thievery',
};
/** The ability each skill uses when the document does not say. */
const SKILL_ABILITY: Record<string, string> = {
  acr: 'dex', arc: 'int', ath: 'str', blu: 'cha', dip: 'cha', dun: 'wis', end: 'con', hea: 'wis', his: 'int',
  ins: 'wis', itm: 'cha', nat: 'wis', prc: 'wis', rel: 'int', stl: 'dex', ste: 'dex', stw: 'cha', thi: 'dex',
};

/**
 * A skill's total as the sheet shows it, or null when the document says nothing about the skill. Plain NPC: the
 * typed `base`. Advanced calculations: half level + the ability's modifier + `training` (0, 5 or 8) + `base`.
 * A file that carries only `value` (older exports) keeps reading it as the total.
 */
export function skillTotal(key: string, sk: unknown, ctx: { advanced: boolean; level: number; abilities: Record<string, number> }, always = false): number | null {
  const d = (sk ?? {}) as Dict;
  const base = num(d.base);
  const training = num(d.training);
  const stored = num(d.value);
  if (ctx.advanced) {
    if (!always && training <= 0 && base === 0) return stored > 0 ? stored : null;
    const ability = str(d.ability) || SKILL_ABILITY[key] || '';
    const mod = Math.floor((num(ctx.abilities[ability], 10) - 10) / 2);
    return Math.floor(ctx.level / 2) + mod + Math.max(0, training) + base;
  }
  if (base !== 0) return base;
  if (stored > 0) return stored;
  return always ? 0 : null;
}

/** The senses a document names: the system's switches (with a range where one is set) and its free-text fields. */
const SENSE_NAMES: Record<string, string> = {
  lv: 'Low-light vision', dv: 'Darkvision', bs: 'Blindsight', tr: 'Tremorsense', ts: 'Truesight', aa: 'All-around vision',
};
export function sensesOf(senses: unknown): string[] {
  const d = (senses ?? {}) as Dict;
  const out: string[] = [];
  const add = (text: string) => { if (text && !out.includes(text)) out.push(text); };
  if (SENSE_NAMES[str(d.basic)]) add(SENSE_NAMES[str(d.basic)]);
  for (const [k, v] of Object.entries((d.special ?? {}) as Dict)) {
    const name = SENSE_NAMES[k];
    if (!name || (v as Dict)?.value !== true) continue;
    const range = (v as Dict).range;
    const r = typeof range === 'number' && range > 0 ? String(range) : str(range);
    add(r ? `${name} ${r}` : name);
  }
  add(str(d.special?.custom));
  add(str(d.custom));
  add(str(d.notes));
  return out;
}

export function mapNpcActor(doc: Dict): Monster {
  const s: Dict = doc.system ?? {};
  const details: Dict = s.details ?? {};
  const level = Math.max(1, Math.min(40, num(details.level, 1)));
  const ab = (k: string) => num(s.abilities?.[k]?.value, 10);
  const abilities = {
    str: ab('str'), con: ab('con'), dex: ab('dex'),
    int: ab('int'), wis: ab('wis'), cha: ab('cha'),
  };
  const roleP = str(details.role?.primary).toLowerCase();
  const roleS = str(details.role?.secondary).toLowerCase();
  const role = (ROLE_SET.has(roleP) ? roleP : 'skirmisher') as MonsterRole;
  const groupRole = (GROUP_SET.has(roleS) ? roleS : 'standard') as Monster['groupRole'];
  const hp = groupRole === 'minion' ? 1 : Math.max(1, num(s.attributes?.hp?.max, 1));
  /** "Advanced calculations" on the NPC's sheet: the sheet works its numbers out instead of showing what was typed. */
  const advanced = s.advancedCals === true;
  const def = (k: string, d: number) => sheetNumber(s.defences?.[k], advanced, 10, d);
  const ac = def('ac', 10), fort = def('fort', 10), ref = def('ref', 10), will = def('wil', 10);
  const init = sheetNumber(s.attributes?.init, advanced, 0, Math.floor((abilities.dex - 10) / 2));
  const resist: Array<{ type: string; value: number }> = [];
  const vuln: Array<{ type: string; value: number }> = [];
  const immune: string[] = [];
  for (const [type, r] of Object.entries((s.resistances ?? {}) as Dict)) {
    const rr = r as Dict;
    if (rr?.immune) immune.push(type);
    else if (num(rr?.value) > 0) resist.push({ type, value: num(rr.value) });
    else if (num(rr?.value) < 0 || num(rr?.vuln) > 0) vuln.push({ type, value: Math.abs(num(rr.value)) || num(rr.vuln) });
  }
  immune.push(...(((s.untypedResistances?.immunities ?? []) as unknown[]).map(str).filter(Boolean)));
  const skills: Record<string, number> = {};
  const skillCtx = { advanced, level, abilities };
  for (const [k, sk] of Object.entries((s.skills ?? {}) as Dict)) {
    if (!SKILL_NAMES[k]) continue;
    const total = skillTotal(k, sk, skillCtx);
    if (total !== null && total !== 0) skills[SKILL_NAMES[k]] = total;
  }
  // Perception is on every statblock: a bare passive number in older files, else the skill as the sheet works it
  // out, else a passive score the file happens to hold.
  const passive = s.passive?.pasprc;
  const perception = typeof passive === 'number' ? (finite(passive) ?? 10) - 10
    : s.skills?.prc !== undefined ? skillTotal('prc', s.skills.prc, skillCtx, true) ?? 0
    : num(passive?.value) > 0 ? num(passive.value) - 10
    : 0;
  const items: Dict[] = Array.isArray(doc.items) ? doc.items : [];
  const powers = items.filter(i => i.type === 'power').map(mapPower);
  const traits = items
    .filter(i => i.type === 'feature')
    .map((i, n) => ({
      id: `fv-trait-${n}`,
      name: str(i.name) || 'Feature',
      description: htmlToWiki(str(i.system?.description?.value)).slice(0, 2000),
    }));

  return {
    id: '',
    name: str(doc.name) || 'Imported creature',
    level,
    role,
    groupRole,
    origin: (str(details.origin).toLowerCase() || 'natural') as Monster['origin'],
    type: (str(details.type).toLowerCase() || 'humanoid') as Monster['type'],
    size: (SIZE_MAP[str(details.size).toLowerCase()] ?? 'medium') as Monster['size'],
    keywords: str(details.other) ? [str(details.other)] : [],
    abilities,
    hp, bloodiedValue: Math.floor(hp / 2),
    ac, fortitude: fort, reflex: ref, will,
    hpOverride: hp, acOverride: ac, fortOverride: fort, refOverride: ref, willOverride: will,
    speed: speedOf(s.movement),
    speedModifiers: [],
    initiative: init, initiativeOverride: init,
    actionPoints: groupRole === 'solo' ? 2 : groupRole === 'elite' ? 1 : 0,
    savingThrows: groupRole === 'solo' ? 5 : groupRole === 'elite' ? 2 : 0,
    resistances: resist,
    immunities: immune,
    vulnerabilities: vuln,
    perception,
    senses: sensesOf(s.senses),
    languages: [],
    skills,
    powers,
    traits,
    equipment: [],
    alignment: str(details.alignment) || 'Unaligned',
    xp: num(details.exp) || calculateXP(level, groupRole),
    tags: ['foundry-import'],
  } as unknown as Monster;
}

// ── Scenes → map shells ─────────────────────────────────────────────────────

export interface FoundrySceneDraft {
  name: string;
  gridWidth: number;
  gridHeight: number;
  walls: WallSegment[];
  doors: DoorSegment[];
  lights: LightSource[];
  /** The Foundry-side image path (NOT importable — file lives in the
   *  user's Foundry data folder). Shown so the user knows what to attach. */
  backgroundPath: string | null;
}

const newId = () => (globalThis.crypto?.randomUUID?.() ?? `fv-${Math.random().toString(36).slice(2)}`);

export function mapScene(doc: Dict, cellSize: number): FoundrySceneDraft {
  const gridPx = num(doc.grid?.size, 100) || 100;
  const scale = cellSize / gridPx;
  const gridWidth = Math.max(4, Math.min(120, Math.round(num(doc.width, 3000) / gridPx)));
  const gridHeight = Math.max(4, Math.min(120, Math.round(num(doc.height, 2000) / gridPx)));
  const walls: WallSegment[] = [];
  const doors: DoorSegment[] = [];
  for (const w of (doc.walls ?? []) as Dict[]) {
    const c = w.c;
    if (!Array.isArray(c) || c.length < 4) continue;
    // move:0 + sight>0 would be our 'ethereal'; sight:0 + move>0 our
    // 'invisible'. Standard walls are 'normal'.
    const type = num(w.move, 1) === 0 ? 'ethereal' as const
      : num(w.sight ?? w.sense, 1) === 0 ? 'invisible' as const : 'normal' as const;
    const id = newId();
    walls.push({ id, x1: c[0] * scale, y1: c[1] * scale, x2: c[2] * scale, y2: c[3] * scale, type });
    const door = num(w.door);
    if (door > 0) {
      doors.push({
        id: newId(), wallId: id, position: 0.5,
        type: door === 2 ? 'secret' : 'regular',
        state: num(w.ds) === 1 ? 'open' : 'closed',
        ...(num(w.ds) === 2 ? { isLocked: true } : {}),
      });
    }
  }
  const lights: LightSource[] = [];
  for (const l of (doc.lights ?? []) as Dict[]) {
    const cfg: Dict = l.config ?? {};
    const radiusPx = Math.max(num(cfg.dim), num(cfg.bright));
    if (l.hidden === true) continue;
    lights.push({
      id: newId(), x: num(l.x) * scale, y: num(l.y) * scale,
      radius: Math.max(0.5, radiusPx / gridPx),
      color: typeof cfg.color === 'string' && cfg.color
        ? parseInt(cfg.color.replace('#', ''), 16) || 0xffdd99 : 0xffdd99,
      intensity: Math.min(1, Math.max(0.1, num(cfg.alpha, 0.5) * 2)),
      animation: 'none',
    });
  }
  return {
    name: str(doc.name) || 'Imported scene',
    gridWidth, gridHeight, walls, doors, lights,
    backgroundPath: str(doc.background?.src) || null,
  };
}

// ── Whole export ────────────────────────────────────────────────────────────

export interface FoundryImportResult {
  worldTitle: string;
  systemId: string;
  monsters: Monster[];
  journals: JournalDraft[];
  scenes: FoundrySceneDraft[];
  skipped: { pcs: number; hazards: number; otherActors: number; looseItems: number; tables: number };
  errors: string[];
}

export function parseFoundryExport(json: unknown, cellSize = 64): FoundryImportResult {
  const j = json as Dict;
  if (!isFoundryExport(j)) throw new Error('Not a Heroic 4e Foundry export (run the export macro from the docs).');
  const systemId = str(j.system?.id);
  const errors: string[] = [];
  const monsters: Monster[] = [];
  const skipped = { pcs: 0, hazards: 0, otherActors: 0, looseItems: (j.items ?? []).length, tables: (j.tables ?? []).length };

  for (const a of (j.actors ?? []) as Dict[]) {
    const t = str(a.type);
    if (t === 'NPC') {
      try { monsters.push(mapNpcActor(a)); }
      catch (e) { errors.push(`Actor "${a.name}": ${String(e).slice(0, 120)}`); }
    } else if (t === 'Player Character') skipped.pcs++;
    else if (t === 'Hazard') skipped.hazards++;
    else skipped.otherActors++;
  }

  const journals: JournalDraft[] = [];
  for (const je of (j.journals ?? []) as Dict[]) {
    try {
      const pages: Dict[] = Array.isArray(je.pages) ? je.pages : [];
      for (const pg of pages) {
        if (str(pg.type) && str(pg.type) !== 'text') continue;
        const body = htmlToWiki(str(pg.text?.content));
        if (!body) continue;
        journals.push({
          title: (pages.length > 1 ? `${str(je.name)} — ${str(pg.name)}` : str(je.name)) || 'Journal page',
          category: 'lore',
          text: body.slice(0, 20000),
          visibleToPlayers: false,
        });
      }
    } catch (e) { errors.push(`Journal "${je.name}": ${String(e).slice(0, 120)}`); }
  }

  const scenes: FoundrySceneDraft[] = [];
  for (const sc of (j.scenes ?? []) as Dict[]) {
    try { scenes.push(mapScene(sc, cellSize)); }
    catch (e) { errors.push(`Scene "${sc.name}": ${String(e).slice(0, 120)}`); }
  }

  return {
    worldTitle: str(j.world?.title) || 'Foundry world',
    systemId, monsters, journals, scenes, skipped, errors,
  };
}
