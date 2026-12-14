/**
 * Masterplan importer v2 — creatures, encounters, and story (roadmap B2).
 *
 * v1 (masterplanImport.ts) ships traps + skill challenges; this module adds
 * the three targets that were blocked on a real project file (we now have
 * four: Keep on the Shadowfell, Demon Queen's Enclave, Dwarfhold, Nightfall):
 *   - Creature / CustomCreature / NPC → our Monster statblock (homebrew)
 *   - Plot-point Encounter elements   → Encounter Builder prep docs
 *   - Plot points / Encyclopedia / Backgrounds → campaign journal drafts
 *
 * FAITHFULNESS RULE (v1's, kept): printed numbers verbatim. Library
 * creatures carry printed HP/AC/defenses — they land as overrides so our
 * builder math never "corrects" the book. CustomCreatures store MODIFIERS
 * over Masterplan's own formulas; we reproduce those formulas exactly
 * (Masterplan/Tools/Statistics.cs) and then apply the modifiers, so the
 * numbers match what the DM saw in Masterplan.
 *
 * Enum orders verified against the Masterplan source (Role.cs, Creature.cs,
 * PowerAction.cs): RoleType Artillery,Blaster,Brute,Controller,Lurker,
 * Obstacle,Skirmisher,Soldier,Warder · RoleFlag Standard,Elite,Solo ·
 * CreatureSize Tiny..Gargantuan · CreatureOrigin Aberrant,Elemental,Fey,
 * Immortal,Natural,Shadow · CreatureType Animate,Beast,Humanoid,MagicalBeast
 * · ActionType None,Standard,Move,Minor,Reaction,Interrupt,Opportunity,Free
 * · PowerUseType Encounter,AtWill,Basic,Daily · DefenceType AC,Fort,Ref,Will.
 */
import { parseNrbf } from './nrbf.js';
import { unlist, mapTrap, mapChallenge } from './masterplanImport.js';
import { calculateXP } from '../engine/monsterMath.js';
import type {
  Monster, MonsterPower, MonsterRole, MonsterActionType, MonsterPowerUsage,
} from '../../../shared/src/monsterTypes.js';

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const num = (v: unknown, d = 0): number => (typeof v === 'number' && isFinite(v) ? v : d);
const enumVal = (v: unknown): number =>
  typeof v === 'number' ? v : ((v as { value__?: number } | null)?.value__ ?? 0);

/** .NET Guid struct (_a.._k) → stable string key for cross-references. */
export function guidStr(g: unknown): string {
  const o = g as Record<string, number> | null;
  if (!o || typeof o._a !== 'number') return '';
  return ['_a', '_b', '_c', '_d', '_e', '_f', '_g', '_h', '_i', '_j', '_k']
    .map(k => (o[k] >>> 0).toString(16)).join('-');
}

// ── Enum tables (source order, see header) ──────────────────────────────────
const SIZES = ['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'] as const;
const ORIGINS = ['aberrant', 'elemental', 'fey', 'immortal', 'natural', 'shadow'] as const;
const CTYPES = ['animate', 'beast', 'humanoid', 'magical beast'] as const;
const DEFENCES = ['AC', 'Fortitude', 'Reflex', 'Will'] as const;
/** Masterplan RoleType → our MonsterRole. Blaster/Obstacle/Warder are trap
 *  roles that occasionally leak onto creatures — nearest combat role. */
const ROLE_MAP: MonsterRole[] = [
  'artillery', 'artillery', 'brute', 'controller', 'lurker',
  'soldier', 'skirmisher', 'soldier', 'soldier',
];

// ── Masterplan's own stat formulas (Tools/Statistics.cs, reproduced) ────────
const mpInitiative = (level: number, roleType: number): number =>
  Math.floor(level / 2) + (roleType === 4 ? 4 : (roleType === 6 || roleType === 7) ? 2 : 0);
const mpHP = (level: number, roleType: number, flag: number, con: number): number => {
  const mult = (roleType === 0 || roleType === 4) ? 6 : roleType === 2 ? 10 : 8;
  let hp = con + (level + 1) * mult;
  if (flag === 1) hp *= 2;
  if (flag === 2) hp *= 4;
  return hp;
};
const mpAC = (level: number, roleType: number): number =>
  level + ((roleType === 0 || roleType === 2) ? 12 : roleType === 7 ? 16 : 14);
const mpNAD = (level: number): number => 12 + level;

// ── Power mapping ───────────────────────────────────────────────────────────
const ACTION_MAP: MonsterActionType[] = [
  'trait', 'standard', 'move', 'minor', 'triggered', 'triggered', 'triggered', 'free',
];
const TRIGGER_KIND = ['', '', '', '', 'reaction', 'interrupt', 'opportunity', ''] as const;

function mapPower(p: Record<string, unknown>, i: number): MonsterPower {
  const action = p.fAction as Record<string, unknown> | null;
  const actionIdx = enumVal(action?.fAction);
  const useIdx = enumVal(action?.fUse); // Encounter, AtWill, Basic, Daily
  const recharge = str(action?.fRecharge);
  const rechargeNum = /([2-6])/.exec(recharge)?.[1];
  const usage: MonsterPowerUsage = rechargeNum ? 'recharge'
    : (useIdx === 1 || useIdx === 2) ? 'at-will' : 'encounter';
  const atk = p.fAttack as Record<string, unknown> | null;
  const range = str(p.fRange);
  const attackType = /^melee/i.test(range) ? 'melee' as const
    : /^ranged/i.test(range) ? 'ranged' as const
    : /^close/i.test(range) ? 'close' as const
    : /^area/i.test(range) ? 'area' as const : undefined;
  const details = str(p.fDetails);
  // "Hit: 2d8 + 5 damage..." → hitDamage/hitEffect when the shape is clean;
  // anything else rides effect verbatim (faithfulness over structure).
  const hitMatch = /^Hit:\s*([^\n\r.;]*damage)[.;]?\s*([\s\S]*)$/i.exec(details);
  const condition = str(p.fCondition);
  const trigger = str(action?.fTrigger);
  // Daily is not a 4e monster usage — keep the printed truth visible.
  const usageNote = useIdx === 3 ? '[Daily] ' : '';

  return {
    id: `mp-${i}-${Math.random().toString(36).slice(2, 8)}`,
    name: str(p.fName) || `Power ${i + 1}`,
    actionType: ACTION_MAP[actionIdx] ?? 'standard',
    usage,
    ...(rechargeNum ? { rechargeValue: Number(rechargeNum) } : {}),
    keywords: str(p.fKeywords).split(/[,;]/).map(s => s.trim()).filter(Boolean),
    ...(attackType ? { attackType } : {}),
    ...(range ? { range } : {}),
    ...(atk && typeof atk.fBonus === 'number'
      ? { attackBonus: atk.fBonus, defense: DEFENCES[enumVal(atk.fDefence)] ?? 'AC' }
      : {}),
    ...(hitMatch
      ? { hitDamage: hitMatch[1].trim(), ...(hitMatch[2].trim() ? { hitEffect: hitMatch[2].trim() } : {}) }
      : details ? { effect: usageNote + details } : {}),
    ...(trigger ? { triggerCondition: trigger } : condition ? { triggerCondition: condition } : {}),
    ...(TRIGGER_KIND[actionIdx] ? { triggerResponse: TRIGGER_KIND[actionIdx] } : {}),
    ...(useIdx === 3 && hitMatch ? { effect: '[Daily]' } : {}),
    sortOrder: i,
  };
}

/** "Stealth +8, Thievery +10" → { stealth: 8, thievery: 10 }. */
function parseSkills(s: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of s.matchAll(/([A-Za-z]+)\s*\+(\d+)/g)) out[m[1].toLowerCase()] = Number(m[2]);
  return out;
}

/** "Resist 10 fire, 5 poison; Vulnerable 5 radiant" style lines are free
 *  text in Masterplan (fResist/fVulnerable/fImmune when present). */
const parseTyped = (s: string) => [...s.matchAll(/(\d+)\s+([a-z]+)/gi)]
  .map(m => ({ type: m[2].toLowerCase(), value: Number(m[1]) }));

export function mapCreature(c: Record<string, unknown>, opts: { custom: boolean }): Monster {
  const role = c.fRole as Record<string, unknown> | null;
  const isMinion = (role?.$type as string ?? '').includes('Minion');
  const roleType = enumVal(role?.fType);
  const roleFlag = enumVal(role?.fFlag);
  const level = Math.max(1, Math.min(40, num(c.fLevel, 1)));
  const ab = (k: string) => num((c[k] as Record<string, unknown> | null)?.fScore, 10);
  const abilities = {
    str: ab('fStrength'), con: ab('fConstitution'), dex: ab('fDexterity'),
    int: ab('fIntelligence'), wis: ab('fWisdom'), cha: ab('fCharisma'),
  };
  const dexMod = Math.floor((abilities.dex - 10) / 2);

  // Printed values (Creature) or formula+modifier (CustomCreature).
  let hp: number, ac: number, fort: number, ref: number, will: number, init: number;
  if (opts.custom) {
    hp = isMinion ? 1 : mpHP(level, roleType, roleFlag, abilities.con) + num(c.fHPModifier);
    ac = mpAC(level, roleType) + num(c.fACModifier);
    fort = mpNAD(level) + num(c.fFortitudeModifier);
    ref = mpNAD(level) + num(c.fReflexModifier);
    will = mpNAD(level) + num(c.fWillModifier);
    init = mpInitiative(level, roleType) + dexMod + num(c.fInitiativeModifier);
  } else {
    hp = isMinion ? 1 : num(c.fHP, 1);
    ac = num(c.fAC, 10); fort = num(c.fFortitude, 10);
    ref = num(c.fReflex, 10); will = num(c.fWill, 10);
    init = num(c.fInitiative, dexMod);
  }

  const movement = str(c.fMovement);
  const speedNum = /(\d+)/.exec(movement)?.[1];
  const speedMods = movement.replace(/^\s*\d+\s*(squares?)?[,;]?\s*/i, '').trim();
  const auras = (unlist(c.fAuras) as Array<Record<string, unknown>>).map((a, i) => ({
    id: `mp-aura-${i}`,
    name: str(a.fName) || 'Aura',
    description: [str(a.fKeywords), str(a.fDetails)].filter(Boolean).join(' — '),
  }));
  const powers = (unlist(c.fCreaturePowers) as Array<Record<string, unknown>>).map(mapPower);

  const groupRole = isMinion ? 'minion' : roleFlag === 1 ? 'elite' : roleFlag === 2 ? 'solo' : 'standard';
  return {
    id: '',
    name: str(c.fName) || 'Imported creature',
    level,
    role: ROLE_MAP[roleType] ?? 'skirmisher',
    groupRole,
    origin: (ORIGINS[enumVal(c.fOrigin)] ?? 'natural') as Monster['origin'],
    type: (CTYPES[enumVal(c.fType)] ?? 'humanoid') as Monster['type'],
    size: (SIZES[enumVal(c.fSize)] ?? 'medium') as Monster['size'],
    keywords: str(c.fKeywords).split(/[,;]/).map(s => s.trim()).filter(Boolean),
    abilities,
    hp, bloodiedValue: Math.floor(hp / 2),
    ac, fortitude: fort, reflex: ref, will,
    // Printed truth wins over our derivation everywhere it displays.
    hpOverride: hp, acOverride: ac, fortOverride: fort, refOverride: ref, willOverride: will,
    speed: speedNum ? Number(speedNum) : 6,
    speedModifiers: speedMods ? speedMods.split(/[,;]/).map(s => s.trim()).filter(Boolean) : [],
    initiative: init, initiativeOverride: init,
    actionPoints: groupRole === 'solo' ? 2 : groupRole === 'elite' ? 1 : 0,
    savingThrows: groupRole === 'solo' ? 5 : groupRole === 'elite' ? 2 : 0,
    ...(c.fRegeneration != null
      ? { regeneration: num((c.fRegeneration as Record<string, unknown>).fValue, 0) } : {}),
    resistances: parseTyped(str(c.fResist)),
    immunities: str(c.fImmune).split(/[,;]/).map(s => s.trim()).filter(Boolean),
    vulnerabilities: parseTyped(str(c.fVulnerable)),
    perception: parseSkills(str(c.fSkills)).perception ?? Math.floor(level / 2) + Math.floor((abilities.wis - 10) / 2),
    senses: str(c.fSenses).split(/[,;]/).map(s => s.trim()).filter(Boolean),
    languages: str(c.fLanguages).split(/[,;]/).map(s => s.trim()).filter(Boolean),
    skills: parseSkills(str(c.fSkills)),
    powers,
    traits: auras,
    equipment: str(c.fEquipment).split(/[,;]/).map(s => s.trim()).filter(Boolean),
    alignment: str(c.fAlignment) || 'Unaligned',
    // Standard DMG XP for level+groupRole — the homebrew detail view shows
    // this raw (browser verify: "XP 0"); the Encounter Builder still
    // re-derives on load regardless.
    xp: calculateXP(level, groupRole),
    tags: ['masterplan-import'],
  } as unknown as Monster;
}

// ── Encounters ──────────────────────────────────────────────────────────────

export interface EncounterDraft {
  name: string;
  notes: string;
  partyLevel: number;
  partySize: number;
  roster: Array<{
    key: string; name: string; level: number;
    groupRole: 'standard' | 'elite' | 'solo' | 'minion';
    role?: string; xp: number; qty: number; source: 'homebrew';
    /** 0.8.349: the imported creature's own stat block (powers and all) — the row has no compendium entry, and
     *  the table / tracker resolvers read this before generating a stand-in from level and role. */
    monsterData: string;
  }>;
}

// ── Story / journal ─────────────────────────────────────────────────────────

export interface JournalDraft {
  title: string;
  category: 'npc' | 'location' | 'quest' | 'lore' | 'other';
  text: string;
  visibleToPlayers: false;
}

/** Masterplan HTML-ish text (\r\n, <b>, <i>, <br>) → our wiki mini-syntax. */
export function htmlToWiki(s: string): string {
  return s
    .replace(/\r\n?/g, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<b>([\s\S]*?)<\/b>/gi, '**$1**')
    .replace(/<i>([\s\S]*?)<\/i>/gi, '*$1*')
    .replace(/<[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface MasterplanProjectV2 {
  name: string;
  monsters: Monster[];
  encounters: EncounterDraft[];
  story: JournalDraft[];
  /** v1 payloads, now ALSO harvested from plot-point encounter elements. */
  traps: unknown[];
  challenges: Array<{ name: string; payload: Record<string, unknown> }>;
  skipped: { tiles: number; regionalMaps: number; magicItems: number; heroes: number };
}

interface PlotWalkCtx {
  nameById: Map<string, string>;
  order: Array<Record<string, unknown>>;
}

function walkPlot(plot: Record<string, unknown> | null, ctx: PlotWalkCtx): void {
  for (const p of unlist(plot?.fPoints) as Array<Record<string, unknown>>) {
    ctx.nameById.set(guidStr(p.fID), str(p.fName));
    ctx.order.push(p);
    if (p.fSubplot) walkPlot(p.fSubplot as Record<string, unknown>, ctx);
  }
}

/** Parse a .masterplan PROJECT into the v2 import set. Library files keep
 *  using v1 (traps/challenges only — libraries carry no plot/encounters). */
export function parseMasterplanProjectV2(buf: Uint8Array): MasterplanProjectV2 {
  const { root } = parseNrbf(buf);
  const r = root as Record<string, unknown> | null;
  if ((r?.$type as string) !== 'Masterplan.Data.Project') {
    throw new Error('Not a Masterplan project file');
  }

  // Creature index: project library creatures (printed) + custom + NPCs.
  const lib = r!.fLibrary as Record<string, unknown> | null;
  const creatureById = new Map<string, Monster>();
  const monsters: Monster[] = [];
  const addAll = (list: unknown, custom: boolean) => {
    for (const c of unlist(list) as Array<Record<string, unknown>>) {
      const m = mapCreature(c, { custom });
      creatureById.set(guidStr(c.fID), m);
      monsters.push(m);
    }
  };
  addAll(lib?.fCreatures, false);
  addAll(r!.fCustomCreatures, true);
  addAll(r!.fNPCs, true);

  // Plot walk (depth-first keeps the reading order of nested subplots).
  const ctx: PlotWalkCtx = { nameById: new Map(), order: [] };
  walkPlot(r!.fPlot as Record<string, unknown>, ctx);

  const party = r!.fParty as Record<string, unknown> | null;
  const partyLevel = Math.max(1, Math.min(30, num(party?.fLevel, 1)));
  const partySize = Math.max(1, Math.min(8, num(party?.fSize, 5)));

  const encounters: EncounterDraft[] = [];
  const traps: unknown[] = lib ? (unlist(lib.fTraps) as Array<Record<string, unknown>>).map(mapTrap) : [];
  const challenges = lib ? (unlist(lib.fSkillChallenges) as Array<Record<string, unknown>>).map(mapChallenge) : [];
  const story: JournalDraft[] = [];

  let n = 0;
  const pad = ctx.order.length >= 10 ? 2 : 1;
  for (const p of ctx.order) {
    n++;
    const title = `${String(n).padStart(pad, '0')}. ${str(p.fName) || 'Plot point'}`;
    const el = p.fElement as Record<string, unknown> | null;
    const elType = (el?.$type as string) ?? '';

    // Attached encounter → prep-doc draft (+ its traps/challenges).
    if (elType.endsWith('.Encounter')) {
      const byRow = new Map<string, { m: Monster; qty: number }>();
      for (const slot of unlist(el!.fSlots) as Array<Record<string, unknown>>) {
        const card = slot.fCard as Record<string, unknown> | null;
        const m = creatureById.get(guidStr(card?.fCreatureID));
        if (!m) continue;
        const qty = Math.max(1, unlist(slot.fCombatData).length);
        const cur = byRow.get(m.name);
        if (cur) cur.qty += qty; else byRow.set(m.name, { m, qty });
      }
      if (byRow.size > 0) {
        encounters.push({
          name: str(p.fName) || title,
          notes: (unlist(el!.fNotes) as Array<Record<string, unknown>>)
            .map(nt => `${str(nt.fTitle)}: ${htmlToWiki(str(nt.fContents))}`.trim())
            .filter(x => x.length > 2).join('\n\n').slice(0, 4000),
          partyLevel, partySize,
          roster: [...byRow.values()].map(({ m, qty }) => ({
            key: Math.random().toString(36).slice(2),
            name: m.name, level: m.level, groupRole: m.groupRole,
            role: m.role, xp: 0, qty, source: 'homebrew' as const,
            monsterData: JSON.stringify(m),
          })),
        });
      }
      for (const t of unlist(el!.fTraps) as Array<Record<string, unknown>>) traps.push(mapTrap(t));
      for (const c of unlist(el!.fSkillChallenges) as Array<Record<string, unknown>>) challenges.push(mapChallenge(c));
    }
    if (elType.endsWith('.TrapElement') && el!.fTrap) traps.push(mapTrap(el!.fTrap as Record<string, unknown>));
    if (elType.endsWith('.SkillChallenge')) challenges.push(mapChallenge(el!));

    // Journal page for the plot point.
    const parts: string[] = [];
    const details = htmlToWiki(str(p.fDetails));
    if (details) parts.push(details);
    const readAloud = htmlToWiki(str(p.fReadAloud));
    if (readAloud) parts.push(`## Read aloud\n${readAloud.split('\n').map(l => l ? `*${l.replace(/\*/g, '')}*` : '').join('\n')}`);
    if (elType.endsWith('.Encounter')) parts.push(`**Encounter:** ${str(p.fName)} (imported to your Encounter Builder)`);
    const links = (unlist(p.fLinks) as unknown[])
      .map(g => ctx.nameById.get(guidStr(g)))
      .filter((x): x is string => !!x);
    if (links.length) parts.push(`**Leads to:** ${links.map(l => `[[${l}]]`).join(' · ')}`);
    const xp = num(p.fAdditionalXP);
    if (xp > 0) parts.push(`**Bonus XP:** ${xp}`);
    story.push({ title, category: 'quest', text: parts.join('\n\n').slice(0, 20000) || '*No details.*', visibleToPlayers: false });
  }

  // Encyclopedia + backgrounds → journal pages.
  const ency = r!.fEncyclopedia as Record<string, unknown> | null;
  for (const e of unlist(ency?.fEntries) as Array<Record<string, unknown>>) {
    const cat = str(e.fCategory).toLowerCase();
    const category = /npc|people|person|character/.test(cat) ? 'npc' as const
      : /place|location|geograph|city|town/.test(cat) ? 'location' as const
      : /quest/.test(cat) ? 'quest' as const : 'lore' as const;
    const body = [htmlToWiki(str(e.fDetails)), str(e.fDM) ? `## DM notes\n${htmlToWiki(str(e.fDM))}` : '']
      .filter(Boolean).join('\n\n');
    story.push({ title: str(e.fName) || 'Encyclopedia entry', category, text: body.slice(0, 20000) || '*Empty.*', visibleToPlayers: false });
  }
  for (const b of unlist(r!.fBackgrounds) as Array<Record<string, unknown>>) {
    const body = htmlToWiki(str(b.fDetails));
    if (!body) continue;
    story.push({ title: str(b.fTitle) || 'Background', category: 'lore', text: body.slice(0, 20000), visibleToPlayers: false });
  }

  return {
    name: str(r!.fName) || 'Masterplan project',
    monsters, encounters, story, traps, challenges,
    skipped: {
      tiles: lib ? unlist(lib.fTiles).length : 0,
      regionalMaps: unlist(r!.fRegionalMaps).length,
      magicItems: lib ? unlist(lib.fMagicItems).length : 0,
      heroes: unlist(r!.fHeroes).length,
    },
  };
}
