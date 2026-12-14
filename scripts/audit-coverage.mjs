#!/usr/bin/env node
/**
 * Proving Grounds coverage audit — "every rule on the sheet, accounted for".
 *
 *   node scripts/audit-coverage.mjs
 *     [--db postgresql://postgres:postgres@localhost:5433/heroic4e]
 *     [--api <address>]                  (homebrew corpus; default: SITE_ORIGIN from the site settings,
 *                                         scripts/lib/site-settings.mjs, else the local API, said in one line)
 *     [--out .local/coverage/baseline]   (writes .json + .md)
 *     [--only powers,features,items,feats,homebrew]
 *     [--classes fighter,wizard] [--level-min 1] [--level-max 30]
 *     [--no-homebrew] [--full] [--families-only]
 *
 * WHAT IT MEASURES. Every element a character sheet can carry into a delve,
 * compiled the way the sheet compiles it:
 *
 *   powers      every PC power (class, hybrid, racial, theme, paragon path,
 *               epic destiny, feat, feature-granted and "other"), levels 1–30,
 *               through `compilePcPower` with the SAME `PcPowerInput` the
 *               sheet builds (usePowerUsage.buildVttPower → heroSetup).
 *   features    class features, racial traits, theme / paragon-path / epic-
 *               destiny features, attributed to their owner by walking the
 *               compendium's grant graph (raw_elements rules), through
 *               `compileFeature` — the override table first, then the one
 *               grammar — exactly as the delve's Start compiles them since
 *               Phase 0 (nothing is silent any more; "projected" now equals
 *               the verdict and is kept for the report's shape).
 *   items       magic items (de-duplicated by base name), weapons, armor,
 *               through `compileItem`: enhancement (the stamp), critical
 *               (crit dice on the weapon), property (compileFeature), powers
 *               (compilePcPower), weapon properties (engine support).
 *   feats       feat text through `compileFeature` (the builder's rule nodes
 *               cover the stat adds; the grammar reads the rest).
 *
 *   --gate      the battery step (verify-all): fails when any element is
 *               silent, when everything-accounted or everything-automated
 *               drops more than half a point below rules-coverage/gate.json, or
 *               when an override entry has no reason. Skips (exit 0, loud)
 *               only when the compendium mirror is unreachable.
 *   homebrew    every homebrew element published on prod (the API with
 *               includeHomebrew=true), through the same paths.
 *
 * VERDICTS (per element and per clause):
 *   automated      the engine (or the builder's stamp) does it, no note
 *   manual         compiled to an explicit player control (a manual predicate)
 *   noPlayEffect   every unautomated clause is in a family the residual policy
 *                  classifies as having no play effect in a delve
 *   noted          fail-loud: the Start notes tell the player, nothing else
 *   silent         the element never reaches the compiler at all
 * "Accounted" = automated + manual + noPlayEffect.
 *
 * Every unautomated note is classified into a CONCEPT FAMILY (regex table
 * below) so the plan's phases can be ordered by corpus frequency; notes no
 * family claims are grouped by normalised pattern under `unclassified`.
 *
 * DATA. The local compendium mirror (postgres on 5433) by default — 1,465 of
 * the 1,500 prod powers cached by the older audit are byte-identical there,
 * 32 differ (curation patches), 3 are missing; the drift is reported. The
 * homebrew corpus comes from prod (it is not in the local mirror), cached
 * under data/cache/homebrew-audit/.
 */

import './lib/ensure-tsx.mjs';
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { GATE_FILE, coverageRunBase } from './lib/coverage-paths.mjs';
import { compendiumApi, localApiNote } from './lib/site-settings.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const HB_CACHE = join(ROOT, 'data', 'cache', 'homebrew-audit');

const args = process.argv.slice(2);
const flag = (name, fallback = null) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
const has = (name) => args.includes(name);

const DB = flag('--db', process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5433/heroic4e');
const API_SOURCE = compendiumApi({ flagValue: flag('--api', null) });
const API = API_SOURCE.base;
const OUT = flag('--out', coverageRunBase(has('--gate') ? 'gate-run' : 'latest'));
const ONLY = new Set((flag('--only', 'powers,features,items,feats,homebrew')).split(',').map(s => s.trim()));
const CLASS_FILTER = flag('--classes', null)?.split(',').map(s => s.trim().toLowerCase()) ?? null;
const LEVEL_MIN = parseInt(flag('--level-min', '1'), 10);
const LEVEL_MAX = parseInt(flag('--level-max', '30'), 10);
const NO_HOMEBREW = has('--no-homebrew');
const FULL = has('--full');
const GATE = has('--gate');

// ── --seated: the seated-sheet audit (Update 1, S13a; the gate from S13a on) ──
// Every character seated in a proving run in the last thirty days, compiled through the sheet's own path
// (heroSetup) and tallied per class, every noted line ranked by the sheets that carry it. It needs the
// client's runtime (import.meta.env, IndexedDB) and the admin SDK, so it runs in its own process under
// scripts/lib/client-env.mjs; the flags after --seated pass through (--days, --limit, --pin, --out, --verbose).
if (has('--seated')) {
  const { spawnSync } = await import('node:child_process');
  const { pathToFileURL } = await import('node:url');
  let tsx = 'tsx';
  try { tsx = import.meta.resolve('tsx'); } catch { /* bare name resolves from cwd */ }
  // `--import` wants a URL (a Windows drive path is read as a scheme).
  const r = spawnSync(process.execPath, ['--import', tsx, '--import', pathToFileURL(join(HERE, 'lib', 'client-env.mjs')).href, join(HERE, 'lib', 'seated-audit.mjs'), ...args.filter(a => a !== '--seated')], { stdio: 'inherit', env: { ...process.env, H4E_TSX_CHILD: '1' } });
  process.exit(r.status ?? 1);
}

// ── The compilers (the sheet's own path) ─────────────────────────────────
const { compilePcPower, stageLinesFrom, companionLinesFrom } = await import('../packages/shared/src/combat/compilePcPower.ts');
const { splitClauses } = await import('../packages/shared/src/combat/effectText.ts');
const { suggestFromNote } = await import('../packages/shared/src/combat/noteSuggestions.ts');
const { compileFeature } = await import('../packages/shared/src/combat/compileFeature.ts');
const { compileItem } = await import('../packages/shared/src/combat/compileItemPower.ts');
const { FEATURE_OVERRIDES } = await import('../packages/shared/src/combat/featureOverrides.ts');
// SC2: a note reads by the residual policy first (`noteFamilyOf`), the way the seated audit's power lines do.
const { FAMILIES, FAMILY_BY_KEY, RESIDUAL_RULE, noteFamilyOf: classifyNote } = await import('../packages/shared/src/combat/families.ts');

// ── Vocabulary ───────────────────────────────────────────────────────────

/** The 46 published classes and their key abilities (primary, secondary, tertiary). */
const CLASS_ABILITIES = {
  ardent: ['cha', 'con', 'wis'], artificer: ['int', 'con', 'wis'], assassin: ['dex', 'cha', 'con'],
  avenger: ['wis', 'dex', 'int'], barbarian: ['str', 'con', 'cha'], bard: ['cha', 'int', 'con'],
  battlemind: ['con', 'wis', 'cha'], berserker: ['str', 'con', 'dex'], binder: ['cha', 'int', 'con'],
  blackguard: ['str', 'cha', 'con'], bladesinger: ['int', 'dex', 'con'], cavalier: ['str', 'cha', 'wis'],
  cleric: ['wis', 'str', 'cha'], druid: ['wis', 'con', 'dex'], elementalist: ['con', 'dex', 'int'],
  executioner: ['dex', 'cha', 'con'], fighter: ['str', 'con', 'dex'], hexblade: ['cha', 'con', 'int'],
  hunter: ['dex', 'wis', 'int'], invoker: ['wis', 'con', 'int'], knight: ['str', 'con', 'dex'],
  mage: ['int', 'wis', 'dex'], monk: ['dex', 'str', 'wis'], paladin: ['str', 'cha', 'wis'],
  protector: ['wis', 'con', 'int'], psion: ['int', 'cha', 'wis'], ranger: ['str', 'dex', 'wis'],
  rogue: ['dex', 'str', 'cha'], runepriest: ['str', 'wis', 'con'], scout: ['dex', 'wis', 'str'],
  seeker: ['wis', 'dex', 'str'], sentinel: ['wis', 'con', 'str'], "sha'ir": ['int', 'dex', 'con'],
  shaman: ['wis', 'int', 'con'], skald: ['cha', 'int', 'con'], slayer: ['str', 'dex', 'con'],
  sorcerer: ['cha', 'str', 'dex'], swordmage: ['int', 'str', 'con'], thief: ['dex', 'cha', 'str'],
  vampire: ['dex', 'cha', 'con'], warden: ['str', 'con', 'wis'], warlock: ['cha', 'con', 'int'],
  warlord: ['str', 'cha', 'int'], warpriest: ['wis', 'str', 'con'], witch: ['int', 'cha', 'con'],
  wizard: ['int', 'wis', 'dex'],
};
const OFFICIAL_CLASSES = Object.keys(CLASS_ABILITIES);

function abilitiesFor(className, level) {
  const keys = CLASS_ABILITIES[className] ?? ['str', 'dex', 'con'];
  const bump = Math.min(6, 2 * Math.floor((level ?? 1) / 8));
  const out = { str: 10, con: 12, dex: 12, int: 10, wis: 12, cha: 10 };
  out[keys[0]] = 18 + bump; out[keys[1]] = 16 + Math.min(4, bump); out[keys[2]] = 14 + Math.min(2, bump);
  return out;
}

/** Weapon properties the engine's WeaponInfo honours today (heroSetup builds none of them from data). */
const WEAPON_PROPERTY_SUPPORT = {
  'high crit': 'automated', brutal: 'automated', reach: 'automated', 'off-hand': 'automated',
  versatile: 'silent', defensive: 'silent', 'heavy thrown': 'partial', 'light thrown': 'partial',
  'load free': 'silent', 'load minor': 'silent', small: 'silent', stout: 'silent', flying: 'silent',
};

// ── Concept families ─────────────────────────────────────────────────────
// The table lives in packages/shared/src/combat/families.ts (the Start
// summary, the log line and the telemetry classify with the same regexes);
// `classifyNote` above is its `familyOf`.

/** "pushes the target 3 squares" → "pushes the target N squares" (for unclassified grouping). */
function normalisePattern(text, name) {
  let s = String(text).toLowerCase();
  if (name) for (const w of name.toLowerCase().match(/[a-z]{4,}/g) ?? []) s = s.replaceAll(w, 'x');
  return s.replace(/\b\d+\s*\[\s*w\s*\]/g, '[W]').replace(/\b\d+d\d+(\s*[+-]\s*\d+)?\b/g, 'NdN')
    .replace(/[+-]?\d+/g, 'N').replace(/\b(?:the|a|an)\s+x\b/g, 'x').replace(/\s+/g, ' ').trim().slice(0, 110);
}

// ── DB ───────────────────────────────────────────────────────────────────

const client = new pg.Client({ connectionString: DB });
try {
  await client.connect();
} catch (err) {
  if (GATE && /ECONNREFUSED|ENOTFOUND|timeout/i.test(String(err?.message ?? err))) {
    // The battery must not block a deploy because the local mirror is down;
    // it says so loudly instead of passing quietly.
    console.error(`[audit] GATE SKIPPED: compendium mirror unreachable at ${DB.replace(/:[^:@/]+@/, ':***@')} (${err.message}) — run the audit once the mirror is up`);
    process.exit(0);
  }
  throw err;
}
const q = async (sql, params = []) => (await client.query(sql, params)).rows;

const ENTRY_COLS = `id, internal_id AS "internalId", category, name, level, tier, source_book AS "sourceBook", keywords,
  action_type AS "actionType", power_usage AS "powerUsage", power_type AS "powerType", fields, flavor, description,
  rules_text AS "rulesText", class_name AS "className", attack_type AS "attackType", display_text AS "displayText",
  magic_item_type AS "magicItemType", item_slot AS "itemSlot", is_homebrew AS "isHomebrew", homebrew_source AS "homebrewSource"`;

console.error('[audit] loading raw_elements (grant graph)…');
const rawRows = await q(`SELECT internal_id, name, element_type, rules, category_refs FROM raw_elements`);
const RAW = new Map();
for (const r of rawRows) RAW.set(r.internal_id, { name: r.name, type: r.element_type, rules: Array.isArray(r.rules) ? r.rules : [], cats: r.category_refs ?? [] });
/** SC1: the rule nodes' tags of an element (compileFeature's carrier rule reads grant / select only). */
const ruleTagsOf = (internalId) => (RAW.get(internalId)?.rules ?? []).map(r => String(r?.tag ?? '')).filter(Boolean);
/** Options of a category select: elements whose category_refs name the category. */
const BY_CATEGORY = new Map();
for (const [id, el] of RAW) for (const c of (Array.isArray(el.cats) ? el.cats : String(el.cats ?? '').split(',')).map(s => String(s).trim()).filter(Boolean)) {
  if (!BY_CATEGORY.has(c)) BY_CATEGORY.set(c, []);
  BY_CATEGORY.get(c).push(id);
}

/** Walk grants and selects from a root; returns Map<internalId, { type, level }>. */
function walkGrants(rootId, maxDepth = 6) {
  const seen = new Map();
  let frontier = [{ id: rootId, level: 0 }];
  for (let depth = 0; depth < maxDepth && frontier.length; depth++) {
    const next = [];
    for (const { id, level } of frontier) {
      const el = RAW.get(id);
      if (!el) continue;
      for (const n of el.rules) {
        const attrs = n.attrs ?? {};
        const lvl = parseInt(attrs.Level ?? attrs.level ?? '0', 10) || level;
        const add = (tid, type) => {
          if (!tid || seen.has(tid)) return;
          seen.set(tid, { type, level: lvl, via: id });
          next.push({ id: tid, level: lvl });
        };
        if (n.tag === 'grant' && attrs.name) add(attrs.name, attrs.type ?? '');
        if (n.tag === 'select') {
          const cat = attrs.Category ?? attrs.category ?? '';
          if (/\|/.test(cat) || /^ID_/.test(cat)) {
            for (const opt of cat.split('|').map(s => s.trim()).filter(Boolean)) {
              if (/^ID_/.test(opt)) {
                add(opt, attrs.type ?? '');
                for (const member of BY_CATEGORY.get(opt) ?? []) add(member, attrs.type ?? '');
              }
            }
          }
        }
      }
    }
    frontier = next;
  }
  return seen;
}

/** Owner maps: internalId → { kind, owner, level }. First owner wins by priority. */
const OWNER = new Map();
function claim(id, kind, owner, level) { if (!OWNER.has(id)) OWNER.set(id, { kind, owner, level }); }
const roots = { class: [], race: [], theme: [], paragonPath: [], epicDestiny: [], feat: [] };
for (const [id, el] of RAW) {
  if (el.type === 'Class') roots.class.push(id);
  else if (el.type === 'Race') roots.race.push(id);
  else if (el.type === 'Theme') roots.theme.push(id);
  else if (el.type === 'Paragon Path') roots.paragonPath.push(id);
  else if (el.type === 'Epic Destiny') roots.epicDestiny.push(id);
  else if (el.type === 'Feat') roots.feat.push(id);
}
console.error(`[audit] roots: ${Object.entries(roots).map(([k, v]) => `${k} ${v.length}`).join(', ')}`);
for (const kind of ['class', 'race', 'theme', 'paragonPath', 'epicDestiny', 'feat']) {
  for (const rootId of roots[kind]) {
    const ownerName = RAW.get(rootId).name;
    for (const [id, info] of walkGrants(rootId)) claim(id, kind, ownerName, info.level);
  }
}

// ── Helpers shared by the corpora ────────────────────────────────────────

const pickField = (fields, ...names) => { for (const n of names) if (typeof fields[n] === 'string' && fields[n].trim()) return fields[n]; return null; };

/** The sheet's mapping (usePowerUsage.buildVttPower + heroSetup), unchanged from audit-pc-power-coverage.mjs. */
/**
 * Update 1 (S4, resource.powerPoints): the card's augment tiers, read exactly as heroSetup reads them —
 * the `Augment` field lists the costs and each tier's lines sit in "<Field> (Augment N)" keys. Without
 * this the 253 augmentable powers compile as their base card only and their tiers are invisible here.
 */
function augmentLinesFrom(fields) {
  const byCost = new Map();
  for (const [key, value] of Object.entries(fields ?? {})) {
    const m = /^\s*(.+?)\s*\(Augment\s+(\d+)\)\s*$/i.exec(key);
    if (!m || typeof value !== 'string' || !value.trim()) continue;
    const cost = parseInt(m[2], 10);
    const bag = byCost.get(cost) ?? {};
    bag[m[1].trim()] = value;
    byCost.set(cost, bag);
  }
  for (const raw of String(fields?.['Augment'] ?? '').split(/[,;]/)) {
    const n = parseInt(raw.trim(), 10);
    if (Number.isFinite(n) && !byCost.has(n)) byCost.set(n, {});
  }
  return byCost.size ? [...byCost.entries()].sort((a, b) => a[0] - b[0]).map(([cost, f]) => ({ cost, fields: f })) : null;
}

function toPcPowerInput(entry) {
  const fields = entry.fields ?? {};
  const augmentLines = augmentLinesFrom(fields);
  const attackLine = fields['Attack'] ?? fields['Primary Attack'] ?? null;
  const defMatch = attackLine ? /\bvs\.?\s+(AC|Fortitude|Reflex|Will)/i.exec(attackLine) : null;
  return {
    id: entry.id, name: entry.name,
    usage: entry.powerUsage ?? fields['_Usage'] ?? fields['Power Usage'] ?? null,
    usageRaw: fields['_Usage'] ?? fields['Power Usage'] ?? entry.powerUsage ?? null,
    actionType: entry.actionType ?? fields['Action Type'] ?? null,
    attackType: entry.attackType ?? fields['Attack Type'] ?? null,
    rangeLine: entry.attackTypeDetail ?? fields['_AttackTypeDetail'] ?? entry.attackType ?? null,
    keywords: Array.isArray(entry.keywords) && entry.keywords.length ? entry.keywords : (fields['Keywords'] ?? '').split(',').map(s => s.trim()).filter(Boolean),
    className: entry.className ?? fields['Class'] ?? null,
    level: entry.level ?? null,
    target: pickField(fields, 'Target', 'Targets', 'Primary Target'),
    attackLine,
    hitLine: pickField(fields, 'Hit'), missLine: pickField(fields, 'Miss'), effectLine: pickField(fields, 'Effect'),
    triggerLine: pickField(fields, 'Trigger'), specialLine: pickField(fields, 'Special'),
    requirementLine: pickField(fields, 'Requirement', 'Requirements'),
    sustainLine: (() => { for (const k of ['Sustain Minor', 'Sustain Move', 'Sustain Standard', ' Sustain Minor', ' Sustain Move', ' Sustain Standard']) if (typeof fields[k] === 'string' && fields[k].trim()) return `${k.trim()}: ${fields[k]}`; return null; })(),
    // 0.8.351 (O-GRAMMAR-C item 5): every Sustain line, as heroSetup.ts `sustainLinesOf` passes them.
    sustainLines: ['Sustain Minor', 'Sustain Move', 'Sustain Standard'].flatMap(k => { const v = fields[k] ?? fields[` ${k}`]; return typeof v === 'string' && v.trim() ? [`${k}: ${v}`] : []; }),
    // S5 (attack.secondaryProse): the stage lines and the Weapon line, read the way heroSetup reads them.
    ...stageLinesFrom(fields),
    // S7 (summon.summon): a summon's special commands, Intrinsic Nature and Symbiosis, read the way heroSetup reads them.
    ...companionLinesFrom(fields),
    computedAttackBonus: attackLine ? 0 : null,
    computedDamageExpression: null,
    targetDefense: defMatch ? defMatch[1] : null,
    type: entry.powerType ?? fields['Power Type'] ?? null,
    ...(augmentLines ? { augmentLines } : {}),
  };
}

const COMBAT_LINE_KEYS = ['Attack', 'Primary Attack', 'Hit', 'Miss', 'Effect', 'Trigger', 'Special', 'Requirement', 'Weapon', ' Weapon', '  Weapon', 'Sustain Minor', 'Sustain Move', 'Sustain Standard', ' Secondary Attack', ' Hit', ' Miss', ' Effect', ' Tertiary Attack', '  Hit',
  // S8a (attack.secondaryProse): the stage "the following attack" announces sits under the indented Attack key.
  ' Attack',
  // S7 (summon.summon): the summon's Intrinsic Nature and Symbiosis compile now, so they count in the denominator too.
  'Intrinsic Nature', 'Instinctive Effect', 'Symbiosis'];
function powerClauseCount(fields) {
  let n = 0;
  for (const k of COMBAT_LINE_KEYS) if (typeof fields[k] === 'string' && fields[k].trim()) n += Math.max(1, splitClauses(fields[k]).length);
  // S7: a summon's or a conjuration's command lines compile now (companionLinesFrom), so they are clauses of the card.
  for (const c of companionLinesFrom(fields).commandLines ?? []) n += Math.max(1, splitClauses(c.text).length);
  // S4: an augment tier's lines are clauses of this card too — they compile now, so they must be counted
  // in the denominator as well as in the notes, or an augmentable power is measured against the wrong total.
  for (const [k, v] of Object.entries(fields)) {
    if (!/\(Augment\s+\d+\)\s*$/i.test(k) || typeof v !== 'string' || !v.trim()) continue;
    n += Math.max(1, splitClauses(v).length);
  }
  return n;
}

const TRIGGER_HEAD = /^(whenever|when|once per (?:round|turn|encounter|day)[^,]*?,\s*(?:when|whenever|if)?|if|while|after|before|each time|the first time|any time|at the (?:start|end) of[^,]*)/i;

/**
 * One element through the delve's own feature compiler. Returns the row
 * fields every corpus shares: the verdict, the notes (every line that is not
 * automated or a control — the residual's none.* families included, so the
 * ranking counts them), the clause counts and the path taken.
 */
function auditProse(text, opts) {
  const c = compileFeature(
    { id: opts.id ?? opts.label, name: opts.label, kind: opts.kind ?? 'classFeature', text, hasBuilderRules: !!opts.builderRules, ...(opts.builderRuleTags ? { builderRuleTags: opts.builderRuleTags } : {}), level: opts.level ?? null },
    { level: opts.level ?? 1, abilities: opts.abilities ?? abilitiesFor(opts.className ?? 'fighter', opts.level ?? 1), className: opts.className ?? null },
  );
  const notedLines = c.lines.filter(l => l.verdict === 'noted' || l.verdict === 'noPlayEffect');
  const notes = notedLines.map(l => l.note ?? l.text);
  return {
    verdict: c.verdict, projected: c.verdict, via: c.via, overrideKey: c.overrideKey ?? null,
    notes, noteCount: notes.length, clauses: c.lines.length,
    noteFamilies: notedLines.map(l => l.family ?? classifyNote(l.note ?? l.text)),
    clausesNoted: notedLines.length,
    lines: c.lines,
    // S2b: a residual line's rule is the compiler's statement (a sentence can be residual by its head while its
    // text as a whole classifies elsewhere); the gate reads this instead of re-classifying the note.
    residualUnruled: c.lines.some(l => l.verdict === 'noPlayEffect' && l.rule == null),
  };
}

// ── Tallies ──────────────────────────────────────────────────────────────

const familyTally = new Map(); // key → { notes, elements:Set, byCorpus:{}, examples:[] }
const unclassified = new Map(); // pattern → { count, example, elements:Set }
const unclassifiedByCorpus = new Map(); // corpus group → Map(pattern → { count, example })
function recordNotes(corpus, element, notes, families = null) {
  for (const [i, note] of notes.entries()) {
    // S2b: the compiler's own family for the line wins over a re-classification of its text (a sentence residual by
    // its head — "After an extended rest, …" — would otherwise be tallied under `misc.trigger`).
    const key = families?.[i] ?? classifyNote(note);
    const t = familyTally.get(key) ?? { notes: 0, elements: new Set(), byCorpus: {}, examples: [] };
    t.notes += 1; t.elements.add(`${corpus}:${element.name}`);
    t.byCorpus[corpus] = (t.byCorpus[corpus] ?? 0) + 1;
    if (t.examples.length < 6 && !t.examples.some(e => e.text === note)) t.examples.push({ element: element.name, corpus, text: String(note).slice(0, 180) });
    familyTally.set(key, t);
    if (key === 'unclassified') {
      const p = normalisePattern(note, element.name);
      const u = unclassified.get(p) ?? { count: 0, example: String(note).slice(0, 160), elements: new Set() };
      u.count += 1; u.elements.add(element.name); unclassified.set(p, u);
      const group = corpus.split('.')[0];
      if (!unclassifiedByCorpus.has(group)) unclassifiedByCorpus.set(group, new Map());
      const m = unclassifiedByCorpus.get(group);
      const g = m.get(p) ?? { count: 0, example: String(note).slice(0, 140), element: element.name };
      g.count += 1; m.set(p, g);
    }
  }
}

const VERDICTS = ['automated', 'manual', 'noPlayEffect', 'noted', 'silent'];
function stat(rows, field = 'verdict') {
  const out = { total: rows.length, automated: 0, manual: 0, noPlayEffect: 0, noted: 0, silent: 0, notes: 0, clauses: 0, clausesNoted: 0 };
  for (const r of rows) { out[r[field]] = (out[r[field]] ?? 0) + 1; out.notes += r.noteCount ?? 0; out.clauses += r.clauses ?? 0; out.clausesNoted += r.clausesNoted ?? 0; }
  out.accounted = out.automated + out.manual + out.noPlayEffect;
  out.accountedPct = +(100 * out.accounted / Math.max(1, out.total)).toFixed(1);
  out.automatedPct = +(100 * (out.automated + out.manual) / Math.max(1, out.total)).toFixed(1);
  out.clausePct = +(100 * (out.clauses - out.clausesNoted) / Math.max(1, out.clauses)).toFixed(1);
  // Playable notes (PLAYABLE-NOTES-PLAN step 5): beside the verdicts, not instead of them (the gate reads the verdicts).
  out.assisted = rows.filter(r => r.assisted).length;
  out.notesAssisted = rows.reduce((n, r) => n + (r.notesAssisted ?? 0), 0);
  out.notesNoted = rows.reduce((n, r) => n + (r.verdict === 'noted' ? (r.notes?.length ?? 0) : 0), 0);
  out.playable = out.accounted + out.assisted;
  out.playablePct = +(100 * out.playable / Math.max(1, out.total)).toFixed(1);
  out.notesAssistedPct = +(100 * out.notesAssisted / Math.max(1, out.notesNoted)).toFixed(1);
  return out;
}

// ── Corpus 1: powers ─────────────────────────────────────────────────────

const THEME_NAMES = new Set([...RAW.values()].filter(e => e.type === 'Theme').map(e => e.name.toLowerCase()));
const PATH_NAMES = new Set([...RAW.values()].filter(e => e.type === 'Paragon Path').map(e => e.name.toLowerCase()));
const DESTINY_NAMES = new Set([...RAW.values()].filter(e => e.type === 'Epic Destiny').map(e => e.name.toLowerCase()));
const RACE_NAMES = new Set([...RAW.values()].filter(e => e.type === 'Race').map(e => e.name.toLowerCase()));

function powerBucket(e) {
  const cls = String(e.className ?? '').toLowerCase().trim();
  const display = String(e.displayText ?? '');
  const owner = OWNER.get(e.internalId);
  const base = cls.replace(/^hybrid\s+/, '');
  // Role-generic and "Any Class" powers are not a class's own; they land in `other`.
  if (['controller', 'defender', 'leader', 'striker', 'any class'].includes(cls)) return { bucket: 'other', owner: cls };
  if (OFFICIAL_CLASSES.includes(base)) return { bucket: 'class', owner: base, hybrid: cls.startsWith('hybrid') };
  if (/racial/i.test(display) || RACE_NAMES.has(cls) || owner?.kind === 'race') return { bucket: 'race', owner: owner?.owner ?? e.className ?? display.replace(/\s+racial.*$/i, '') };
  if (THEME_NAMES.has(cls) || owner?.kind === 'theme') return { bucket: 'theme', owner: owner?.owner ?? e.className };
  if (PATH_NAMES.has(cls) || owner?.kind === 'paragonPath') return { bucket: 'paragonPath', owner: owner?.owner ?? e.className };
  if (DESTINY_NAMES.has(cls) || owner?.kind === 'epicDestiny') return { bucket: 'epicDestiny', owner: owner?.owner ?? e.className };
  if (cls === 'feat' || /feat power/i.test(display) || owner?.kind === 'feat') return { bucket: 'feat', owner: owner?.owner ?? 'feat' };
  if (owner?.kind === 'class') return { bucket: 'class', owner: owner.owner.toLowerCase().replace(/^hybrid\s+/, ''), featurePower: true };
  return { bucket: 'other', owner: e.className ?? display ?? 'other' };
}

function compilePowerEntry(e, corpus, bucketInfo) {
  const level = e.level ?? 1;
  const abilities = abilitiesFor(bucketInfo.owner, level);
  const input = toPcPowerInput(e);
  let compiled;
  try { compiled = compilePcPower(input, { level, abilities, weaponDieExpr: '1d8', enduranceTrained: false }); }
  catch (err) { return { threw: err.message }; }
  const notes = compiled.notAutomated ?? [];
  const manual = compiled.def.requires?.kind === 'manual';
  let verdict = notes.length === 0 ? (manual ? 'manual' : 'automated') : 'noted';
  if (verdict === 'noted' && notes.map(classifyNote).every(k => FAMILY_BY_KEY[k]?.effect === 'none')) verdict = 'noPlayEffect';
  const clauses = powerClauseCount(e.fields ?? {});
  return { verdict, projected: verdict, notes, noteCount: notes.length, clauses, clausesNoted: Math.min(clauses, notes.length), manual };
}

const results = { powers: [], features: [], items: [], feats: [], homebrew: [] };
let threw = 0;

if (ONLY.has('powers')) {
  console.error('[audit] powers…');
  const rows = await q(`SELECT ${ENTRY_COLS} FROM entries WHERE category='power' AND NOT is_homebrew`);
  for (const e of rows) {
    const lvl = e.level ?? null;
    if (lvl != null && (lvl < LEVEL_MIN || lvl > LEVEL_MAX)) continue;
    const b = powerBucket(e);
    if (CLASS_FILTER && !(b.bucket === 'class' && CLASS_FILTER.includes(b.owner))) continue;
    const pt = String(e.powerType ?? '').toLowerCase();
    if (b.bucket === 'class' && !b.featurePower && pt && !['attack', 'utility', 'feature', 'pact boon'].includes(pt)) continue;
    const r = compilePowerEntry(e, 'powers', b);
    if (r.threw) { threw += 1; continue; }
    const row = { id: e.id, internalId: e.internalId, name: e.name, kind: b.bucket, owner: String(b.owner ?? '').toLowerCase(), hybrid: !!b.hybrid, featurePower: !!b.featurePower, level: lvl, usage: e.powerUsage ?? null, ...r };
    results.powers.push(row);
    recordNotes(`powers.${b.bucket}`, row, r.notes);
  }
}

// ── Corpus 2: features (class features, racial traits, theme/path/destiny features) ──

function featureKind(e) {
  const owner = OWNER.get(e.internalId);
  if (e.category === 'racial-trait') return { kind: 'racialTrait', owner: owner?.owner ?? (e.fields?.Class ? RAW.get(e.fields.Class)?.name : null) ?? 'unknown race' };
  if (!owner) return { kind: 'unattributed', owner: 'none' };
  if (owner.kind === 'class') {
    const o = owner.owner.toLowerCase();
    return o.startsWith('hybrid') ? { kind: 'hybridFeature', owner: o.replace(/^hybrid\s+/, '') } : { kind: 'classFeature', owner: o };
  }
  if (owner.kind === 'theme') return { kind: 'themeFeature', owner: owner.owner };
  if (owner.kind === 'paragonPath') return { kind: 'pathFeature', owner: owner.owner };
  if (owner.kind === 'epicDestiny') return { kind: 'destinyFeature', owner: owner.owner };
  if (owner.kind === 'race') return { kind: 'racialTrait', owner: owner.owner };
  if (owner.kind === 'feat') return { kind: 'featFeature', owner: owner.owner };
  return { kind: 'unattributed', owner: 'none' };
}

function auditFeature(e, corpusLabel) {
  const k = featureKind(e);
  const level = e.level ?? OWNER.get(e.internalId)?.level ?? null;
  const r = auditProse(`${e.description ?? ''}`.trim(), {
    id: e.internalId ?? e.id, label: e.name, kind: k.kind, builderRules: !!(e.rulesText && e.rulesText.trim()),
    // SC1: the rule nodes' tags from raw_elements (grant / select only = a carrier, compileFeature's intro-prose rule).
    builderRuleTags: ruleTagsOf(e.internalId),
    level: level ?? 1, className: k.kind === 'classFeature' || k.kind === 'hybridFeature' ? k.owner : null,
    abilities: abilitiesFor(k.kind === 'classFeature' || k.kind === 'hybridFeature' ? k.owner : 'fighter', level ?? 1),
  });
  const row = {
    id: e.id, internalId: e.internalId, name: e.name, kind: k.kind, owner: String(k.owner).toLowerCase(), level,
    verdict: r.verdict, projected: r.projected, via: r.via === 'override' ? 'override' : r.via === 'builder' ? 'builder' : r.verdict === 'automated' && r.via === 'empty' ? 'empty' : 'grammar',
    ...(r.overrideKey ? { overrideKey: r.overrideKey } : {}),
    notes: r.notes, noteFamilies: r.noteFamilies, noteCount: r.noteCount, clauses: r.clauses, clausesNoted: r.clausesNoted, residualUnruled: r.residualUnruled,
  };
  recordNotes(`${corpusLabel}.${k.kind}`, row, r.notes, r.noteFamilies);
  return row;
}

if (ONLY.has('features')) {
  console.error('[audit] features…');
  const rows = await q(`SELECT ${ENTRY_COLS} FROM entries WHERE category IN ('class-feature','racial-trait') AND NOT is_homebrew`);
  for (const e of rows) {
    const k = featureKind(e);
    if (CLASS_FILTER && !(['classFeature', 'hybridFeature'].includes(k.kind) && CLASS_FILTER.includes(k.owner))) continue;
    results.features.push(auditFeature(e, 'features'));
  }
}

// ── Corpus 3: items ──────────────────────────────────────────────────────

const baseName = (n) => String(n).replace(/\s*\+\d+$/, '').replace(/\s*\((?:heroic|paragon|epic) tier\)$/i, '').trim();

/** One magic item, weapon or armor through `compileItem` (the delve's own path). */
function auditItem(e, base, enhancement) {
  const f = e.fields ?? {};
  const c = compileItem(
    { id: e.internalId ?? e.id, name: base, fields: f, enhancement, level: e.level ?? null, slot: e.itemSlot ?? null, category: e.category, hasBuilderRules: !!(e.rulesText && e.rulesText.trim()) },
    { level: Math.max(1, e.level ?? 1), abilities: abilitiesFor('fighter', Math.max(1, e.level ?? 1)), weaponDieExpr: '1d8' },
  );
  const notedLines = c.lines.filter(l => l.verdict === 'noted' || l.verdict === 'noPlayEffect');
  const notes = notedLines.map(l => l.note ?? l.text);
  const noteFamilies = notedLines.map(l => l.family ?? classifyNote(l.note ?? l.text));
  const residualUnruled = c.lines.some(l => l.verdict === 'noPlayEffect' && l.rule == null);
  return { c, notes, noteFamilies, residualUnruled };
}

if (ONLY.has('items')) {
  console.error('[audit] items…');
  const seen = new Map();
  const rows = await q(`SELECT ${ENTRY_COLS} FROM entries WHERE category IN ('item','weapon','armor') AND NOT is_homebrew ORDER BY level NULLS FIRST, name`);
  for (const e of rows) {
    const f = e.fields ?? {};
    if (e.category === 'armor') {
      const row = { id: e.id, internalId: e.internalId, name: e.name, kind: 'armor', owner: String(f['Armor Category'] ?? f['Armor Type'] ?? '').toLowerCase(), level: null,
        verdict: 'automated', projected: 'automated', notes: [], noteCount: 0, clauses: 1, clausesNoted: 0, via: 'builder' };
      results.items.push(row);
      continue;
    }
    if (e.category === 'weapon') {
      const { c, notes, noteFamilies, residualUnruled } = auditItem(e, e.name, 0);
      const props = String(f.Properties ?? '').split(/,\s*/).map(p => p.trim().toLowerCase()).filter(Boolean);
      const row = { id: e.id, internalId: e.internalId, name: e.name, kind: 'weapon', owner: String(f.Group ?? '').toLowerCase(), level: null,
        verdict: c.verdict, projected: c.verdict, notes, noteFamilies, noteCount: notes.length, clauses: Math.max(1, c.lines.length), clausesNoted: c.lines.filter(l => l.verdict !== 'automated').length, properties: props, residualUnruled };
      results.items.push(row);
      recordNotes('items.weapon', row, notes, noteFamilies);
      continue;
    }
    // magic items: de-duplicate by base name (the +N / tier variants share their text)
    const base = baseName(e.name);
    if (seen.has(base)) { seen.get(base).variants += 1; continue; }
    const enhancement = parseInt(/\+(\d+)\s*$/.exec(e.name)?.[1] ?? String(f.Enhancement ?? '').replace(/[^0-9]/g, '') ?? '0', 10) || 0;
    const { c, notes, noteFamilies, residualUnruled } = auditItem(e, base, enhancement);
    const row = { id: e.id, internalId: e.internalId, name: base, kind: 'magicItem', owner: String(e.magicItemType ?? '').toLowerCase(), slot: e.itemSlot ?? null, level: e.level ?? null, variants: 1,
      verdict: c.verdict, projected: c.verdict, notes, noteFamilies, noteCount: notes.length, residualUnruled,
      clauses: c.lines.length, clausesNoted: c.lines.filter(l => l.verdict !== 'automated' && l.verdict !== 'manual').length,
      lines: { enhancement: !!f.Enhancement, critical: !!f.Critical, property: !!f.Property, power: c.powers.length > 0, critDieExpr: c.critDieExpr } };
    seen.set(base, row);
    results.items.push(row);
    recordNotes(`items.${row.owner.replace(/\s+/g, '_') || 'magicItem'}`, row, notes, noteFamilies);
  }
}

// ── Corpus 4: feats ──────────────────────────────────────────────────────

if (ONLY.has('feats')) {
  console.error('[audit] feats…');
  const rows = await q(`SELECT ${ENTRY_COLS} FROM entries WHERE category='feat' AND NOT is_homebrew`);
  for (const e of rows) {
    const r = auditProse(e.description ?? '', { id: e.internalId ?? e.id, label: e.name, kind: 'feat', builderRules: !!(e.rulesText && e.rulesText.trim()), builderRuleTags: ruleTagsOf(e.internalId), level: 1 });
    const row = { id: e.id, internalId: e.internalId, name: e.name, kind: 'feat', owner: String(e.fields?.Tier ?? '').toLowerCase(), level: null,
      verdict: r.verdict, projected: r.projected, via: r.via, notes: r.notes, noteFamilies: r.noteFamilies, noteCount: r.noteCount, clauses: r.clauses, clausesNoted: r.clausesNoted, residualUnruled: r.residualUnruled };
    results.feats.push(row);
    recordNotes('feats', row, r.notes, r.noteFamilies);
  }
}

// ── Corpus 5: homebrew (prod API) ────────────────────────────────────────

let GAP_MS = 290; let lastAt = 0;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function getJson(url, attempts = 4) {
  for (let a = 0; a < attempts; a++) {
    const wait = GAP_MS - (Date.now() - lastAt); if (wait > 0) await sleep(wait);
    lastAt = Date.now();
    let res; try { res = await fetch(url); } catch { await sleep(2000); continue; }
    if (res.ok) return res.json();
    if (res.status === 429 && GAP_MS < 900) GAP_MS += 60;
    await sleep(2500 * (a + 1));
  }
  throw new Error(`unreachable: ${url}`);
}
async function homebrewEntries() {
  mkdirSync(HB_CACHE, { recursive: true });
  const indexPath = join(HB_CACHE, '_index.json');
  let index = existsSync(indexPath) ? JSON.parse(readFileSync(indexPath, 'utf8')) : null;
  if (!index || has('--refresh-homebrew')) {
    index = [];
    for (const cat of ['power', 'item', 'feat', 'race', 'racial-trait', 'class-feature', 'class', 'theme', 'paragon-path', 'epic-destiny', 'weapon', 'armor']) {
      let cursor = null; let pages = 0;
      for (;;) {
        const url = `${API}/api/entries?category=${cat}&includeHomebrew=true&limit=200&sort=name${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
        const data = await getJson(url); pages++;
        for (const e of data.items ?? []) if (e.isHomebrew) index.push({ id: e.id, category: cat, name: e.name });
        cursor = data.cursor ?? null;
        if (!cursor || (data.items ?? []).length === 0 || pages > 80) break;
      }
      console.error(`[audit] homebrew ${cat}: ${index.filter(i => i.category === cat).length} (${pages} pages)`);
    }
    writeFileSync(indexPath, JSON.stringify(index, null, 1));
  }
  const out = [];
  for (const it of index) {
    const p = join(HB_CACHE, `${it.id}.json`);
    let e = existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null;
    if (!e) {
      try { const d = await getJson(`${API}/api/entries/${it.id}`); e = d?.entry ?? d; if (e?.id) writeFileSync(p, JSON.stringify(e, null, 1)); } catch (err) { console.error(`[audit] homebrew ${it.id} failed: ${err.message}`); }
    }
    if (e?.id) out.push({ ...e, category: it.category });
  }
  return out;
}

if (ONLY.has('homebrew') && !NO_HOMEBREW) {
  if (API_SOURCE.source === 'local') console.error(localApiNote('audit', API));
  console.error('[audit] homebrew (prod)…');
  let entries = [];
  try { entries = await homebrewEntries(); } catch (err) { console.error(`[audit] homebrew unavailable: ${err.message}`); }
  for (const e of entries) {
    const src = e.homebrewSource ?? 'homebrew';
    if (e.category === 'power') {
      const b = powerBucket({ ...e, internalId: e.internalId });
      const r = compilePowerEntry(e, 'homebrew', b.bucket === 'class' ? b : { owner: 'fighter' });
      if (r.threw) { threw += 1; continue; }
      const row = { id: e.id, internalId: e.internalId, name: e.name, kind: `power.${b.bucket}`, owner: src, level: e.level ?? null, ...r };
      results.homebrew.push(row); recordNotes('homebrew.power', row, r.notes);
    } else if (e.category === 'class-feature' || e.category === 'racial-trait') {
      const row = auditFeature(e, 'homebrew'); row.owner = src; row.kind = `feature.${e.category}`;
      results.homebrew.push(row);
    } else if (e.category === 'feat') {
      const r = auditProse(e.description ?? '', { id: e.internalId ?? e.id, label: e.name, kind: 'feat', builderRules: !!e.rulesText, level: 1 });
      const row = { id: e.id, internalId: e.internalId, name: e.name, kind: 'feat', owner: src, level: null, verdict: r.verdict, projected: r.projected, via: r.via, notes: r.notes, noteCount: r.noteCount, clauses: r.clauses, clausesNoted: r.clausesNoted, residualUnruled: r.residualUnruled };
      results.homebrew.push(row); recordNotes('homebrew.feat', row, r.notes);
    } else if (e.category === 'item' || e.category === 'weapon' || e.category === 'armor') {
      if (e.category === 'armor') {
        results.homebrew.push({ id: e.id, internalId: e.internalId, name: e.name, kind: `item.${e.category}`, owner: src, level: e.level ?? null, verdict: 'automated', projected: 'automated', notes: [], noteCount: 0, clauses: 1, clausesNoted: 0, via: 'builder' });
      } else {
        const { c, notes } = auditItem({ ...e, rulesText: e.rulesText ?? null }, e.name, parseInt(/\+(\d+)\s*$/.exec(e.name)?.[1] ?? '0', 10) || 0);
        const row = { id: e.id, internalId: e.internalId, name: e.name, kind: `item.${e.category}`, owner: src, level: e.level ?? null, verdict: c.verdict, projected: c.verdict, notes, noteCount: notes.length, clauses: Math.max(1, c.lines.length), clausesNoted: c.lines.filter(l => l.verdict !== 'automated' && l.verdict !== 'manual').length };
        results.homebrew.push(row); recordNotes('homebrew.item', row, notes);
      }
    } else {
      // races, classes, themes, paths, destinies: their text is builder-side; their features/powers are audited above.
      const row = { id: e.id, internalId: e.internalId, name: e.name, kind: e.category, owner: src, level: null, verdict: 'automated', projected: 'automated', notes: [], noteCount: 0, clauses: 0, clausesNoted: 0, via: 'builder' };
      results.homebrew.push(row);
    }
  }
}

await client.end();

// ── Report ───────────────────────────────────────────────────────────────

const band = (lvl) => (lvl == null ? 'unleveled' : lvl <= 10 ? 'heroic' : lvl <= 20 ? 'paragon' : 'epic');
const by = (rows, keyFn) => { const m = new Map(); for (const r of rows) { const k = keyFn(r); if (!m.has(k)) m.set(k, []); m.get(k).push(r); } return m; };
const sortedMap = (m) => [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));

// Playable notes (PLAYABLE-NOTES-PLAN step 5): a noted line is ASSISTED when the delve offers at least one by-hand
// action read from its own words (suggestFromNote — the offers the Not-automated panel shows when the line happens).
// A noted element is assisted when every one of its lines is. The verdicts and the gate are unchanged: this is the
// second measure, and "playable" = accounted (automated + manual + no play effect) + assisted.
for (const rows of Object.values(results)) for (const r of rows) {
  if (r.verdict !== 'noted' || !r.notes?.length) continue;
  let offered = 0;
  for (const n of r.notes) { try { if (suggestFromNote(n).length) offered += 1; } catch { /* no offer */ } }
  r.notesAssisted = offered;
  r.assisted = offered === r.notes.length;
}

const summary = {};
summary.powers = stat(results.powers);
summary.powersByKind = Object.fromEntries(sortedMap(by(results.powers, r => r.kind)).map(([k, v]) => [k, stat(v)]));
summary.powersByBand = Object.fromEntries(sortedMap(by(results.powers.filter(r => r.kind === 'class'), r => band(r.level))).map(([k, v]) => [k, stat(v)]));
summary.powersByClass = Object.fromEntries(sortedMap(by(results.powers.filter(r => r.kind === 'class'), r => r.owner)).map(([k, v]) => [k, {
  all: stat(v), heroic: stat(v.filter(r => band(r.level) === 'heroic')), paragon: stat(v.filter(r => band(r.level) === 'paragon')), epic: stat(v.filter(r => band(r.level) === 'epic')),
}]));
summary.features = stat(results.features);
summary.featuresProjected = stat(results.features, 'projected');
summary.featuresByKind = Object.fromEntries(sortedMap(by(results.features, r => r.kind)).map(([k, v]) => [k, { today: stat(v), projected: stat(v, 'projected') }]));
summary.classFeaturesByClass = Object.fromEntries(sortedMap(by(results.features.filter(r => r.kind === 'classFeature'), r => r.owner)).map(([k, v]) => [k, { today: stat(v), projected: stat(v, 'projected') }]));
summary.racialTraitsByRace = Object.fromEntries(sortedMap(by(results.features.filter(r => r.kind === 'racialTrait'), r => r.owner)).map(([k, v]) => [k, { today: stat(v), projected: stat(v, 'projected') }]));
summary.items = stat(results.items);
summary.itemsProjected = stat(results.items, 'projected');
summary.itemsByKind = Object.fromEntries(sortedMap(by(results.items, r => r.kind)).map(([k, v]) => [k, { today: stat(v), projected: stat(v, 'projected') }]));
summary.magicItemsByType = Object.fromEntries(sortedMap(by(results.items.filter(r => r.kind === 'magicItem'), r => r.owner)).map(([k, v]) => [k, { today: stat(v), projected: stat(v, 'projected') }]));
summary.feats = stat(results.feats);
summary.featsProjected = stat(results.feats, 'projected');
summary.homebrew = stat(results.homebrew);
summary.homebrewProjected = stat(results.homebrew, 'projected');
summary.homebrewByKind = Object.fromEntries(sortedMap(by(results.homebrew, r => r.kind)).map(([k, v]) => [k, { today: stat(v), projected: stat(v, 'projected') }]));

const allRows = [...results.powers, ...results.features, ...results.items, ...results.feats, ...results.homebrew];
summary.everything = stat(allRows);
summary.everythingProjected = stat(allRows, 'projected');
summary.threw = threw;

const families = [...familyTally.entries()].map(([key, t]) => ({
  key, label: FAMILY_BY_KEY[key]?.label ?? key,
  effect: FAMILY_BY_KEY[key]?.effect ?? null, concept: FAMILY_BY_KEY[key]?.concept ?? null,
  notes: t.notes, elements: t.elements.size, byCorpus: t.byCorpus, examples: t.examples,
})).sort((a, b) => b.elements - a.elements || b.notes - a.notes);
const unclassifiedTop = [...unclassified.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 120)
  .map(([pattern, u]) => ({ pattern, count: u.count, elements: u.elements.size, example: u.example, sample: [...u.elements].slice(0, 5) }));

const compact = (r) => FULL ? r : { ...r, notes: undefined, noteFamilies: undefined, families: [...new Set(r.noteFamilies ?? (r.notes ?? []).map(classifyNote))] };
const json = {
  generatedAt: new Date().toISOString(), db: DB.replace(/:[^:@/]+@/, ':***@'), api: API, levelMin: LEVEL_MIN, levelMax: LEVEL_MAX,
  classes: OFFICIAL_CLASSES, verdicts: VERDICTS,
  summary, families, unclassifiedTop,
  elements: { powers: results.powers.map(compact), features: results.features.map(compact), items: results.items.map(compact), feats: results.feats.map(compact), homebrew: results.homebrew.map(compact) },
};
mkdirSync(dirname(resolve(ROOT, `${OUT}.json`)), { recursive: true });
writeFileSync(resolve(ROOT, `${OUT}.json`), JSON.stringify(json, null, FULL ? 1 : 0));

// ── The residual (the policy is in rules-coverage/README.md) ─────────────────────────────────────────
// Every line the residual policy classifies as "no play effect", with its family and its rule number, grouped
// the way a player reads a sheet: by class, race, theme, paragon path, epic destiny, feat and item. Written by
// a full audit (every corpus, no class filter; the gate run and a partial run leave the published file alone);
// `scripts/publish-residual.mjs` copies it to the client's public data with a manifest pointer, the Start
// summary links the "no play effect" group to /proving-grounds/coverage, and the release posts quote its numbers.
const RULE_LABELS = { 1: 'out of play: changes nothing the engine models in a delve and offers no action a player could take in one', 2: 'builder-side: resolved before the delve begins, by the builder\'s interpreter', 3: 'already enforced: restates a rule the engine enforces by default' };
function residualLinesOf(row) {
  const out = [];
  const notes = row.notes ?? [];
  for (const [i, note] of notes.entries()) {
    const family = row.noteFamilies?.[i] ?? classifyNote(note);
    if (FAMILY_BY_KEY[family]?.effect !== 'none') continue;
    out.push({ text: String(note).slice(0, 240), family, rule: RESIDUAL_RULE[family] ?? null });
  }
  return out;
}
/** Which page group an element belongs to, and the owner it is listed under. */
function residualGroupOf(corpus, row) {
  if (corpus === 'powers') {
    const g = { class: 'class', race: 'race', theme: 'theme', paragonPath: 'path', epicDestiny: 'destiny', feat: 'feat' }[row.kind] ?? 'other';
    return { group: g, owner: g === 'feat' ? 'feat powers' : row.owner || 'other' };
  }
  if (corpus === 'features') {
    const g = { classFeature: 'class', hybridFeature: 'class', racialTrait: 'race', themeFeature: 'theme', pathFeature: 'path', destinyFeature: 'destiny', featFeature: 'feat' }[row.kind] ?? 'other';
    return { group: g, owner: g === 'feat' ? 'feat features' : g === 'other' ? 'unattributed features' : row.owner || 'other' };
  }
  if (corpus === 'items') return { group: 'item', owner: row.kind === 'magicItem' ? (row.owner || 'magic item') : row.kind };
  if (corpus === 'feats') return { group: 'feat', owner: row.owner ? `${row.owner} tier` : 'feats' };
  return { group: 'other', owner: `homebrew (${row.owner || 'homebrew'})` };
}
const residualFull = ONLY.has('powers') && ONLY.has('features') && ONLY.has('items') && ONLY.has('feats') && !CLASS_FILTER && LEVEL_MIN <= 1 && LEVEL_MAX >= 30;
if (residualFull && !GATE) {
  const groups = {};
  const byRule = { 1: 0, 2: 0, 3: 0 };
  const byFamily = new Map();
  let lineCount = 0; let elementCount = 0; let unruled = 0;
  for (const [corpus, rows] of Object.entries(results)) {
    for (const row of rows) {
      const lines = residualLinesOf(row);
      if (lines.length === 0) continue;
      const { group, owner } = residualGroupOf(corpus, row);
      const g = (groups[group] ??= {});
      const list = (g[owner] ??= []);
      list.push({ name: row.name, kind: row.kind, level: row.level ?? null, verdict: row.verdict, lines });
      elementCount += 1;
      for (const l of lines) {
        lineCount += 1;
        if (l.rule) byRule[l.rule] += 1; else unruled += 1;
        byFamily.set(l.family, (byFamily.get(l.family) ?? 0) + 1);
      }
    }
  }
  for (const g of Object.values(groups)) for (const list of Object.values(g)) list.sort((a, b) => (a.level ?? 0) - (b.level ?? 0) || a.name.localeCompare(b.name));
  const pick = (s) => ({ total: s.total, automated: s.automated + s.manual, automatedPct: s.automatedPct, accounted: s.accounted, accountedPct: s.accountedPct, noPlayEffect: s.noPlayEffect, noted: s.noted, silent: s.silent });
  const residual = {
    generatedAt: json.generatedAt,
    command: `node scripts/audit-coverage.mjs --out ${OUT}`,
    corpora: [...ONLY].filter(k => k !== 'homebrew' || !NO_HOMEBREW),
    policy: 'rules-coverage/README.md',
    rules: Object.fromEntries(Object.entries(RULE_LABELS).map(([n, label]) => [n, { label, lines: byRule[n] }])),
    summary: { everything: pick(summary.everything), powers: pick(summary.powers), features: pick(summary.features), items: pick(summary.items), feats: pick(summary.feats), homebrew: pick(summary.homebrew) },
    totals: { lines: lineCount, elements: elementCount, linesWithoutRule: unruled },
    families: [...byFamily.entries()].sort((a, b) => b[1] - a[1]).map(([key, lines]) => ({ key, label: FAMILY_BY_KEY[key]?.label ?? key, rule: RESIDUAL_RULE[key] ?? null, lines })),
    groupOrder: ['class', 'race', 'theme', 'path', 'destiny', 'feat', 'item', 'other'],
    groups,
  };
  const resPath = resolve(ROOT, coverageRunBase('residual'));
  writeFileSync(`${resPath}.json`, JSON.stringify(residual));
  const rmd = [];
  rmd.push(`# Proving Grounds — the residual (no play effect), ${json.generatedAt.slice(0, 16).replace('T', ' ')} UTC`);
  rmd.push('');
  rmd.push(`Every line of combat text the delve classifies as **no play effect**, with its family and its rule (rules-coverage/README.md). ${lineCount} lines on ${elementCount} elements${unruled ? `; **${unruled} without a rule**` : '; every line carries a rule'}. Everything: ${summary.everything.accountedPct}% accounted, ${summary.everything.automatedPct}% automated over ${summary.everything.total} elements.`);
  rmd.push('');
  rmd.push('| rule | meaning | lines |');
  rmd.push('|---|---|---|');
  for (const [n, label] of Object.entries(RULE_LABELS)) rmd.push(`| ${n} | ${label} | ${byRule[n]} |`);
  rmd.push('');
  rmd.push('| family | rule | lines |');
  rmd.push('|---|---|---|');
  for (const f of residual.families) rmd.push(`| \`${f.key}\` ${f.label} | ${f.rule ?? '—'} | ${f.lines} |`);
  for (const group of residual.groupOrder) {
    const g = groups[group];
    if (!g) continue;
    rmd.push('');
    rmd.push(`## ${{ class: 'By class', race: 'By race', theme: 'By theme', path: 'By paragon path', destiny: 'By epic destiny', feat: 'Feats', item: 'Items', other: 'Other' }[group]}`);
    for (const owner of Object.keys(g).sort()) {
      rmd.push('');
      rmd.push(`### ${owner} (${g[owner].length})`);
      for (const el of g[owner]) for (const l of el.lines) rmd.push(`- **${el.name}**${el.level != null ? ` (L${el.level})` : ''} · rule ${l.rule ?? '?'} \`${l.family}\` · ${l.text.replace(/\|/g, '/')}`);
    }
  }
  writeFileSync(`${resPath}.md`, rmd.join('\n'));
  console.log(`[audit] RESIDUAL: ${lineCount} lines on ${elementCount} elements (rule 1: ${byRule[1]}, rule 2: ${byRule[2]}, rule 3: ${byRule[3]}${unruled ? `, WITHOUT A RULE: ${unruled}` : ''}) → ${coverageRunBase('residual')}.{json,md}`);
}

// ── Markdown ─────────────────────────────────────────────────────────────
const pct = (n, d) => `${(100 * n / Math.max(1, d)).toFixed(1)}%`;
const md = [];
md.push(`# Proving Grounds coverage audit — ${json.generatedAt.slice(0, 16).replace('T', ' ')} UTC`);
md.push('');
md.push(`Command: \`node scripts/audit-coverage.mjs --out ${OUT}\` · levels ${LEVEL_MIN}–${LEVEL_MAX} · compendium mirror on 5433 (prod for homebrew).`);
md.push('');
md.push('Verdicts: **automated** (the engine or the builder\'s stamp does it, no note) · **manual** (an explicit player control) · **noPlayEffect** (every unautomated clause is in a family the residual policy classifies as no play effect, with its rule) · **noted** (fail-loud: the Start summary tells the player, with the concept family) · **silent** (the element never reaches a compiler — zero since Phase 0). Accounted = automated + manual + noPlayEffect. Every corpus goes through the compilers the delve\'s Start uses (compilePcPower, compileFeature, compileItem); "projected" equals the verdict and is kept for the report\'s shape.');
md.push('');
const line = (label, s, p) => `| ${label} | ${s.total} | ${s.automated} | ${s.manual} | ${s.noPlayEffect} | ${s.noted} | ${s.silent} | **${s.accountedPct}%** | ${s.automatedPct}% | ${s.clausePct}% |${p ? ` ${p.accountedPct}% / ${p.automatedPct}% |` : ' — |'}`;
md.push('## Headline');
md.push('');
md.push('| corpus | elements | automated | manual | no play effect | noted | silent | accounted | automated % | clauses ok | projected (accounted / automated) |');
md.push('|---|---|---|---|---|---|---|---|---|---|---|');
md.push(line('PC powers (all kinds)', summary.powers));
for (const [k, s] of Object.entries(summary.powersByKind)) md.push(line(`&nbsp;&nbsp;powers.${k}`, s));
md.push(line('features (class, racial, theme, path, destiny)', summary.features, summary.featuresProjected));
for (const [k, s] of Object.entries(summary.featuresByKind)) md.push(line(`&nbsp;&nbsp;${k}`, s.today, s.projected));
md.push(line('items (magic items de-duplicated, weapons, armor)', summary.items, summary.itemsProjected));
for (const [k, s] of Object.entries(summary.itemsByKind)) md.push(line(`&nbsp;&nbsp;${k}`, s.today, s.projected));
md.push(line('feats', summary.feats, summary.featsProjected));
md.push(line('homebrew (prod)', summary.homebrew, summary.homebrewProjected));
for (const [k, s] of Object.entries(summary.homebrewByKind)) md.push(line(`&nbsp;&nbsp;${k}`, s.today, s.projected));
md.push(line('**everything**', summary.everything, summary.everythingProjected));
md.push('');
md.push('## Playable (automated + manual + no play effect + assisted)');
md.push('');
md.push('**Assisted**: a noted element whose every noted line gets at least one by-hand offer read from its words (the Not-automated panel in the delve: one tap applies it through the engine, the log says "by hand"). Every other noted line still has the panel\'s manual controls (a condition with its clock, damage, healing, temporary hit points).');
md.push('');
md.push('| corpus | elements | accounted | assisted | **playable** | noted lines with an offer |');
md.push('|---|---|---|---|---|---|');
const pline = (label, s) => `| ${label} | ${s.total} | ${s.accounted} (${s.accountedPct}%) | ${s.assisted} | **${s.playable} (${s.playablePct}%)** | ${s.notesAssisted} / ${s.notesNoted} (${s.notesAssistedPct}%) |`;
md.push(pline('PC powers (all kinds)', summary.powers));
for (const [k, s] of Object.entries(summary.powersByKind)) md.push(pline(`&nbsp;&nbsp;powers.${k}`, s));
md.push(pline('features', summary.features));
md.push(pline('items', summary.items));
md.push(pline('feats', summary.feats));
md.push(pline('**everything**', summary.everything));
md.push('');
md.push(`Class powers by tier: ${Object.entries(summary.powersByBand).map(([k, s]) => `${k} ${s.automated + s.manual}/${s.total} (${s.automatedPct}%)`).join(' · ')}. ${threw ? `${threw} powers threw during compile.` : ''}`);
md.push('');
md.push('## Class powers, per class (automated / total)');
md.push('');
md.push('| class | heroic | paragon | epic | all | notes/power |');
md.push('|---|---|---|---|---|---|');
for (const [cls, s] of Object.entries(summary.powersByClass)) md.push(`| ${cls} | ${s.heroic.automated + s.heroic.manual}/${s.heroic.total} (${s.heroic.automatedPct}%) | ${s.paragon.automated + s.paragon.manual}/${s.paragon.total} (${s.paragon.automatedPct}%) | ${s.epic.automated + s.epic.manual}/${s.epic.total} (${s.epic.automatedPct}%) | ${s.all.automated + s.all.manual}/${s.all.total} (${s.all.automatedPct}%) | ${(s.all.notes / Math.max(1, s.all.total)).toFixed(2)} |`);
md.push('');
md.push('## Class features, per class (today → projected through the grammar)');
md.push('');
md.push('| class | features | today accounted | today automated | projected accounted | projected automated | silent today |');
md.push('|---|---|---|---|---|---|---|');
for (const [cls, s] of Object.entries(summary.classFeaturesByClass)) md.push(`| ${cls} | ${s.today.total} | ${s.today.accountedPct}% | ${s.today.automatedPct}% | ${s.projected.accountedPct}% | ${s.projected.automatedPct}% | ${s.today.silent} |`);
md.push('');
md.push('## Racial traits, per race (today → projected)');
md.push('');
md.push('| race | traits | today accounted | projected accounted | projected automated | silent today |');
md.push('|---|---|---|---|---|---|');
for (const [race, s] of Object.entries(summary.racialTraitsByRace)) md.push(`| ${race} | ${s.today.total} | ${s.today.accountedPct}% | ${s.projected.accountedPct}% | ${s.projected.automatedPct}% | ${s.today.silent} |`);
md.push('');
md.push('## Magic items by type (de-duplicated base names; today → projected)');
md.push('');
md.push('| type | items | today accounted | projected accounted | projected automated |');
md.push('|---|---|---|---|---|');
for (const [t, s] of Object.entries(summary.magicItemsByType)) md.push(`| ${t || '(none)'} | ${s.today.total} | ${s.today.accountedPct}% | ${s.projected.accountedPct}% | ${s.projected.automatedPct}% |`);
md.push('');
md.push('## Concept families, ranked by elements affected');
md.push('');
md.push('Every unautomated note (powers today; features, items and feats through the projected grammar pass) classified once. `none` = the residual policy classifies the family as no play effect; `concept` = the engine concept the family needs beyond a grammar rule.');
md.push('');
md.push('| # | family | elements | notes | effect / concept | where (top corpora) | example |');
md.push('|---|---|---|---|---|---|---|');
families.forEach((f, i) => {
  const where = Object.entries(f.byCorpus).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, n]) => `${k} ${n}`).join(', ');
  const ex = f.examples[0] ? `${f.examples[0].element}: ${f.examples[0].text.replace(/\|/g, '/').slice(0, 110)}` : '';
  md.push(`| ${i + 1} | \`${f.key}\` ${f.label} | ${f.elements} | ${f.notes} | ${f.effect ?? ''}${f.concept ? ` · ${f.concept}` : ''} | ${where} | ${ex} |`);
});
md.push('');
md.push('## Unclassified note patterns (top 60)');
md.push('');
md.push('| count | elements | pattern | example |');
md.push('|---|---|---|---|');
for (const u of unclassifiedTop.slice(0, 60)) md.push(`| ${u.count} | ${u.elements} | ${u.pattern.replace(/\|/g, '/')} | ${u.example.replace(/\|/g, '/').slice(0, 120)} (${u.sample.slice(0, 2).join(', ')}) |`);
md.push('');
md.push('## Unclassified by corpus (top 25 each)');
md.push('');
for (const [group, m] of [...unclassifiedByCorpus.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  const top = [...m.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 25);
  md.push(`**${group}** (${[...m.values()].reduce((s, g) => s + g.count, 0)} notes, ${m.size} patterns): ${top.map(([p, g]) => `${g.count}× "${g.example.replace(/\|/g, '/').slice(0, 90)}" (${g.element})`).join(' · ')}`);
  md.push('');
}
md.push('## Worst elements (most notes)');
md.push('');
for (const [label, rows] of [['powers', results.powers], ['features', results.features], ['items', results.items], ['feats', results.feats], ['homebrew', results.homebrew]]) {
  const worst = [...rows].sort((a, b) => b.noteCount - a.noteCount).slice(0, 12).filter(r => r.noteCount > 0);
  if (!worst.length) continue;
  md.push(`**${label}:** ${worst.map(r => `${r.name} (${r.kind}${r.owner ? `, ${r.owner}` : ''}, ${r.noteCount})`).join(' · ')}`);
  md.push('');
}
writeFileSync(resolve(ROOT, `${OUT}.md`), md.join('\n'));

console.log(md.slice(0, 40).join('\n'));
console.log(`\n[audit] wrote ${OUT}.json and ${OUT}.md`);

// ── The gate (verify-all step) ───────────────────────────────────────────
const overridesWithoutReason = FEATURE_OVERRIDES.filter(d => !d.reason || String(d.reason).trim().length < 20).map(d => d.key);
console.log(`[audit] OVERRIDES: ${FEATURE_OVERRIDES.length} entries, ${overridesWithoutReason.length} without a reason${overridesWithoutReason.length ? ` (${overridesWithoutReason.join(', ')})` : ''}`);
if (GATE) {
  const gatePath = GATE_FILE;
  const gate = existsSync(gatePath) ? JSON.parse(readFileSync(gatePath, 'utf8')) : { accountedPct: 0, automatedPct: 0 };
  const failures = [];
  if (summary.everything.silent > 0) failures.push(`${summary.everything.silent} silent element(s)`);
  if (summary.everything.accountedPct < gate.accountedPct - 0.5) failures.push(`everything accounted ${summary.everything.accountedPct}% < pinned ${gate.accountedPct}% − 0.5`);
  if (summary.everything.automatedPct < gate.automatedPct - 0.5) failures.push(`everything automated ${summary.everything.automatedPct}% < pinned ${gate.automatedPct}% − 0.5`);
  // Per corpus too: a gain in one corpus must not hide a regression in another.
  for (const [corpus, pin] of Object.entries(gate.corpora ?? {})) {
    const s = summary[corpus];
    if (!s) continue;
    if (s.accountedPct < pin.accountedPct - 0.5) failures.push(`${corpus} accounted ${s.accountedPct}% < pinned ${pin.accountedPct}% − 0.5`);
    if (s.automatedPct < pin.automatedPct - 0.5) failures.push(`${corpus} automated ${s.automatedPct}% < pinned ${pin.automatedPct}% − 0.5`);
    if (s.silent > 0) failures.push(`${corpus}: ${s.silent} silent`);
  }
  if (overridesWithoutReason.length) failures.push(`override entries without a reason: ${overridesWithoutReason.join(', ')}`);
  // A residual line must carry its rule. Where the compiler speaks line by line (features, item properties), the
  // line's own `rule` is the statement (S2b: a sentence can be residual by its HEAD — "After an extended rest, …" —
  // while its text as a whole would classify elsewhere); rows without lines keep the note-family check.
  const residualWithoutRule = (r) => typeof r.residualUnruled === 'boolean'
    ? r.residualUnruled
    : (r.notes ?? []).some(n => !FAMILY_BY_KEY[classifyNote(n)]?.effect);
  // S8b (the residual gate, Phase 8): a residual line without a rule fails the gate outright — the policy admits a
  // line only with a rule, so this is no longer a switch in gate.json.
  const unruledRows = allRows.filter(r => r.verdict === 'noPlayEffect' && residualWithoutRule(r));
  if (unruledRows.length) failures.push(`a residual line without a rule (${unruledRows.length} element(s): ${unruledRows.slice(0, 5).map(r => r.name).join(', ')})`);
  // S8b: the phase's floor — the audit fails when everything-automated is under it. The floor is read from
  // gate.json (`floors.automatedPct`, the plan's 99) and ENFORCED when `floors.enforced` is true; until Phase 8
  // closes it is printed on every run and not enforced, so the battery stays honest about a number the sessions
  // have not reached yet (the Part 8 entry of the session that turns it on says why).
  const floor = gate.floors ?? null;
  if (floor?.automatedPct != null) {
    const met = summary.everything.automatedPct >= floor.automatedPct;
    const line = `[audit] RESIDUAL GATE: silent ${summary.everything.silent}, every residual line ruled: ${unruledRows.length === 0 ? 'yes' : 'NO'}, everything automated ${summary.everything.automatedPct}% vs the phase's floor ${floor.automatedPct}% — ${met ? 'met' : 'NOT MET'}${floor.enforced ? '' : ' (printed, not enforced: gate.json floors.enforced is false)'}`;
    console.log(line);
    if (!met && floor.enforced) failures.push(`everything automated ${summary.everything.automatedPct}% < the phase's floor ${floor.automatedPct}%`);
  }
  // S13a: the gate number from S13a on is the seated-sheet audit's (`--seated`, pinned under `seated`); the
  // battery cannot re-run it (Firestore, the API) so it prints the pin here and the seated run compares itself.
  if (gate.seated?.automatedPct != null) console.log(`[audit] SEATED (pinned ${gate.seated.generatedAt?.slice(0, 10) ?? '?'}): automated lines ${gate.seated.automatedPct}% (accounted ${gate.seated.accountedPct}%) over ${gate.seated.lines} lines on ${gate.seated.sheets} seated sheets — re-run with \`node scripts/audit-coverage.mjs --seated\``);
  if (failures.length) {
    console.error(`[audit] GATE FAILED: ${failures.join('; ')} (pinned in ${gatePath})`);
    process.exit(1);
  }
  console.log(`[audit] GATE OK: silent 0, everything ${summary.everything.accountedPct}% / ${summary.everything.automatedPct}% (pinned ${gate.accountedPct}% / ${gate.automatedPct}%); ${['powers', 'features', 'items', 'feats'].map(k => `${k} ${summary[k].accountedPct}/${summary[k].automatedPct}`).join(', ')}; ${FEATURE_OVERRIDES.length} overrides with reasons`);
}
console.log(`[audit] EVERYTHING: ${summary.everything.accounted}/${summary.everything.total} accounted (${summary.everything.accountedPct}%), ${summary.everything.automated + summary.everything.manual} automated (${summary.everything.automatedPct}%); projected ${summary.everythingProjected.accountedPct}% / ${summary.everythingProjected.automatedPct}%`);
console.log(`[audit] POWERS: ${summary.powers.automated + summary.powers.manual}/${summary.powers.total} automated (${summary.powers.automatedPct}%), ${(summary.powers.notes / Math.max(1, summary.powers.total)).toFixed(2)} notes/power`);
