/**
 * Pack JSON export/import — share homebrew packs as files (Discord, forums,
 * backups) without needing an account link. The file carries the pack info
 * plus every entry; import creates a fresh private pack owned by the
 * importer.
 */

import type { FirestoreHomebrewPack, FirestoreHomebrewEntry, HomebrewEntry, RuleNode } from '@heroic4e/shared';
import { homebrewEntryToBundle, isPartImport, ruleCollisionKey, looksLikeIdList, splitIdList } from './homebrewResolve.js';
import { homebrewMundaneWeapon, homebrewMundaneArmor } from './homebrewWeapon.js';
import { entryVisibilityChoice } from './homebrewVisibility.js';
import { savedTieCategory } from './weaponTieSave.js';
import { siteLabel } from '../site.js';

export const PACK_FORMAT = 'heroic4e-pack';
export const PACK_FORMAT_VERSION = 1;

export interface PackExport {
  format: typeof PACK_FORMAT;
  formatVersion: number;
  exportedAt: string;
  /** 0.8.351 (H-GIFT2): `hiddenFromPlayers` — the pack's "hide its items from players" default travels with the
   *  file; each entry carries its own `visibilityChoice` / `visibility`. */
  pack: { name: string; description: string; tags: string[]; hiddenFromPlayers?: boolean };
  entries: Array<Omit<HomebrewEntry, 'createdAt' | 'updatedAt'>>;
}

export function buildPackExport(
  pack: FirestoreHomebrewPack,
  entries: FirestoreHomebrewEntry[],
): PackExport {
  return {
    format: PACK_FORMAT,
    formatVersion: PACK_FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    pack: {
      name: pack.name,
      description: pack.description ?? '',
      tags: pack.tags ?? [],
      ...(pack.hiddenFromPlayers === true ? { hiddenFromPlayers: true } : {}),
    },
    entries: entries.map((e) => {
      const { id: _id, packId: _packId, createdAt: _c, updatedAt: _u, ...rest } = e;
      return rest;
    }),
  };
}

/** Trigger a browser download of the export JSON. */
export function downloadPackExport(data: PackExport): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${data.pack.name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'pack'}.h4e-pack.json`;
  a.click();
  URL.revokeObjectURL(url);
}

/** Parse + validate an imported pack file. Throws with a readable message. */
export function parsePackExport(text: string): PackExport {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Not a valid JSON file.');
  }
  const d = data as Partial<PackExport>;
  if (d.format !== PACK_FORMAT) {
    throw new Error('This is not a Heroic 4e pack file (.h4e-pack.json).');
  }
  if (typeof d.formatVersion !== 'number' || d.formatVersion > PACK_FORMAT_VERSION) {
    throw new Error('This pack file was made by a newer version of the site — refresh and try again.');
  }
  if (!d.pack?.name || !Array.isArray(d.entries)) {
    throw new Error('Pack file is missing its pack info or entries.');
  }
  if (d.entries.length > 500) {
    throw new Error('Pack file has too many entries (max 500).');
  }
  for (const e of d.entries) {
    if (!e || typeof (e as HomebrewEntry).name !== 'string' || typeof (e as HomebrewEntry).category !== 'string') {
      throw new Error('Pack file contains a malformed entry.');
    }
    // 0.8.351: only the two known values survive; the importer's Firestore layer resolves the enforced one.
    const ent = e as Record<string, unknown>;
    for (const k of ['visibility', 'visibilityChoice']) {
      if (k in ent && ent[k] !== 'dm' && ent[k] !== 'players' && ent[k] !== null) delete ent[k];
    }
  }
  if (d.pack.hiddenFromPlayers !== undefined && typeof d.pack.hiddenFromPlayers !== 'boolean') delete d.pack.hiddenFromPlayers;
  return d as PackExport;
}

// ── CBLoader .part export (corpus goodwill ask: round-trip trust) ───────────
// A .part file is CBLoader's custom-content format: a <D20Rules> document of
// <RulesElement> children, the same shape as combined.dnd40.xml. Exporting a
// pack as .part means homebrew made here loads in the old offline Character
// Builder — the "your data is never trapped" promise pointed the other way.
// Monsters/companions are skipped (CBLoader is character-side only).

const CB_TYPE: Record<string, string> = {
  power: 'Power', feat: 'Feat', item: 'Magic Item', ritual: 'Ritual',
  race: 'Race', class: 'Class', theme: 'Theme', background: 'Background',
  'paragon-path': 'Paragon Path', 'epic-destiny': 'Epic Destiny',
  // 0.8.349: the categories are camelCase ('paragonPath') — the kebab keys above never matched, and a pack's paragon
  // paths and epic destinies were left out of its .part export.
  paragonPath: 'Paragon Path', epicDestiny: 'Epic Destiny',
};

const xmlEsc = (s: string): string => s
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

const stripHtml = (s: string): string => s.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').trim();

/** 0.8.347: a race or class written in the editor keeps its mechanics in its FIELDS — ability and skill
 *  bonuses, speed, size, vision, hit points, proficiencies — and the builder synthesizes the rule nodes at load. A
 *  .part needs those nodes written out, or the file loaded back (here or into CBLoader) has a race with no ability
 *  bonuses. An import keeps its own rules as they are; synthetic child grants (traits and features the text makes)
 *  stay out, since nothing in the file defines them. */
export function exportRulesFor(e: FirestoreHomebrewEntry, packName: string): RuleNode[] {
  const authored = (e.rules ?? []).filter(r => r && r.tag);
  if (isPartImport(e) || (e.category !== 'race' && e.category !== 'class')) return authored;
  try {
    const root = homebrewEntryToBundle(e, packName)[0];
    const synthesized = (root?.rules ?? []).filter(r => {
      const name = String(r.attrs?.name ?? '');
      if (r.tag === 'textstring') return name !== '_CLASSNAME';
      if (r.tag === 'statadd' || r.tag === 'select') return true;
      return r.tag === 'grant' && /^ID_INTERNAL_(SIZE|VISION|COUNTSAS|PROFICIENCY)/i.test(name);
    });
    const seen = new Set(authored.map(ruleCollisionKey));
    return [...authored, ...synthesized.filter(r => !seen.has(ruleCollisionKey(r)))];
  } catch {
    return authored;
  }
}

export function buildPartExport(
  pack: FirestoreHomebrewPack,
  entries: FirestoreHomebrewEntry[],
): { xml: string; exported: number; skipped: number } {
  const slug = pack.name.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '') || 'PACK';
  // 0.8.351 (H-GIFT2): who sees what rides on two extra attributes CBLoader ignores — the pack's items default on
  // <D20Rules h4e-hidden-from-players="true">, an entry's own choice on <RulesElement h4e-visibility="dm|players">.
  const parts: string[] = [
    '<?xml version="1.0" encoding="utf-8"?>',
    // A comment may not hold "--": a site name that has it would make the file unreadable.
    `<!-- Exported from ${siteLabel().replace(/-{2,}/g, '-')} — load with CBLoader as a .part file. -->`,
    `<D20Rules game-system="D&amp;D4E"${pack.hiddenFromPlayers === true ? ' h4e-hidden-from-players="true"' : ''}>`,
  ];
  let n = 0, skipped = 0;
  for (const e of entries) {
    // 0.8.349: a mundane weapon goes back out as the `type="Weapon"` element it came in as.
    const asWeapon = !!homebrewMundaneWeapon(e);
    // 0.8.351 (B-HBW2): plain armor goes back out as the `type="Armor"` element it came in as (or was written as).
    const asArmor = !asWeapon && !!homebrewMundaneArmor(e);
    const cbType = asWeapon ? 'Weapon' : asArmor ? 'Armor' : CB_TYPE[e.category];
    if (!cbType) { skipped++; continue; }
    n++;
    const iid = `ID_H4E_${slug}_${String(n).padStart(3, '0')}`;
    const choice = entryVisibilityChoice(e);
    const visAttr = choice ? ` h4e-visibility="${choice}"` : '';
    parts.push(`  <RulesElement name="${xmlEsc(e.name)}" type="${xmlEsc(cbType)}" internal-id="${iid}" source="Heroic4e Homebrew: ${xmlEsc(pack.name)}"${visAttr}>`);
    if (e.flavor) parts.push(`    <Flavor>${xmlEsc(e.flavor)}</Flavor>`);
    if (e.printPrereqs) parts.push(`    <print-prereqs>${xmlEsc(e.printPrereqs)}</print-prereqs>`);
    // 0.8.351 (B-HBW2): an id list in Category is the element's CBLoader `<Category>` (an import keeps its refs there)
    // — a custom weapon naming ID_FMP_WEAPON_40 is a longbow to the Character Builder only as the element.
    const fields = e.fields ?? {};
    // 0.8.353 (E-EXPORT3): a plain weapon's saved official-weapon tie joins its <Category> (utils/weaponTieSave.ts) — the
    // Character Builder then reads "Quillwood Longbow" as a Longbow too.
    const tiedCategory = asWeapon ? savedTieCategory(fields) : [];
    const categoryIds = tiedCategory.length ? tiedCategory : looksLikeIdList(fields['Category']) ? splitIdList(fields['Category']) : null;
    if (categoryIds?.length) parts.push(`    <Category>${xmlEsc(categoryIds.join(','))}</Category>`);
    for (const [k, v] of Object.entries(fields)) {
      if (!v || k.startsWith('_') || k === 'monsterData' || ((asWeapon || asArmor) && k === 'Element Type')) continue;
      if (k === 'Category' && categoryIds?.length) continue;
      // The editor writes `Weapon Group`; CBLoader reads `Group` (both are read here on the way back in).
      const name = asWeapon && k === 'Weapon Group' && !fields['Group'] ? 'Group' : k;
      parts.push(`    <specific name="${xmlEsc(name)}">${xmlEsc(String(v))}</specific>`);
    }
    const rules = exportRulesFor(e, pack.name);
    if (rules.length > 0) {
      parts.push('    <rules>');
      for (const r of rules) {
        const attrs = Object.entries(r.attrs ?? {})
          .map(([k, v]) => `${k}="${xmlEsc(String(v))}"`).join(' ');
        parts.push(`      <${r.tag}${attrs ? ' ' + attrs : ''} />`);
      }
      parts.push('    </rules>');
    }
    const body = stripHtml(e.description ?? '');
    if (body) parts.push(`    ${xmlEsc(body)}`);
    parts.push('  </RulesElement>');
  }
  parts.push('</D20Rules>');
  return { xml: parts.join('\n'), exported: n, skipped };
}

export function downloadPartExport(pack: FirestoreHomebrewPack, xml: string): void {
  const blob = new Blob([xml], { type: 'application/xml' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${pack.name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'pack'}.part`;
  a.click();
  URL.revokeObjectURL(a.href);
}
