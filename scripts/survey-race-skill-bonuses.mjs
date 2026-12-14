/**
 * Survey: which races are missing their racial skill bonuses?
 *
 * Ground truth: IWS compendium race entries ("Skill Bonuses : +2 X, +2 Y").
 * Ours: /api/interpreter/entry-bundle/<raceId> (API_URL, else SITE_ORIGIN from scripts/lib/site-settings.mjs, else the
 * local API, said in one line) — look for skill Misc
 * statadds anywhere in the bundle.
 *
 * Usage: node scripts/survey-race-skill-bonuses.mjs <path-to-iws-race-index.js>
 * (fetch the index first:
 *   curl -s https://raw.githubusercontent.com/mbutler/iws.mx-dnd/master/dnd/4e_database_files/race/_index.js -o /tmp/iws-race-idx.js )
 */
import { readFileSync } from 'node:fs';
import { compendiumApiBase } from './lib/site-settings.mjs';

const API = compendiumApiBase({ envNames: ['API_URL'], label: 'survey-race-skill-bonuses' });
const SKILLS = ['Acrobatics','Arcana','Athletics','Bluff','Diplomacy','Dungeoneering','Endurance','Heal','History','Insight','Intimidate','Nature','Perception','Religion','Stealth','Streetwise','Thievery'];

const iwsText = readFileSync(process.argv[2], 'utf8');

function iwsSkillBonuses(raceName) {
  // Entries look like: "<Name> RACIAL TRAITS ... Skill Bonuses : +2 Arcana, +2 History. <NextTrait>"
  const re = new RegExp(raceName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' RACIAL TRAITS([\\s\\S]{0,900}?)(?:[A-Z][a-z]+ RACIAL TRAITS|$)');
  const m = iwsText.match(re);
  if (!m) return null; // race not found in IWS index
  const sb = m[1].match(/Skill Bonuses\s*:\s*([^.]*)\./);
  if (!sb) return []; // race found, no skill bonuses line
  const out = [];
  for (const part of sb[1].split(',')) {
    const pm = part.match(/\+(\d+)\s+([A-Za-z]+)/);
    if (pm && SKILLS.includes(pm[2])) out.push(`${pm[2]}+${pm[1]}`);
  }
  return out;
}

const races = await (await fetch(`${API}/api/builder/races`)).json();
const rows = [];
for (const race of races) {
  const res = await fetch(`${API}/api/interpreter/entry-bundle/${encodeURIComponent(race.internalId)}`);
  if (!res.ok) { rows.push({ race: race.name, error: res.status }); continue; }
  const data = await res.json();
  const entries = Array.isArray(data) ? data : (data.entries ?? []);
  const ours = [];
  for (const e of entries) {
    for (const r of (e.rules ?? [])) {
      if (r.tag !== 'statadd') continue;
      const n = r.attrs?.name ?? '';
      const skill = n.endsWith(' Misc') ? n.slice(0, -5) : (SKILLS.includes(n) ? n : null);
      if (skill && SKILLS.includes(skill)) ours.push(`${skill}${r.attrs?.value ?? ''}`);
    }
  }
  const iws = iwsSkillBonuses(race.name);
  const oursNorm = [...new Set(ours)].sort();
  const iwsNorm = iws ? [...iws].sort() : null;
  const match = iwsNorm === null ? 'NO-IWS' : JSON.stringify(oursNorm) === JSON.stringify(iwsNorm) ? 'OK' : 'MISMATCH';
  rows.push({ race: race.name, id: race.internalId, iws: iwsNorm, ours: oursNorm, match });
}
for (const r of rows) {
  if (r.match !== 'OK') console.log(`${r.match.padEnd(9)} ${r.race.padEnd(22)} iws=${JSON.stringify(r.iws)} ours=${JSON.stringify(r.ours)} ${r.id ?? ''}`);
}
console.log(`\n${rows.filter(r => r.match === 'OK').length} OK / ${rows.filter(r => r.match === 'MISMATCH').length} MISMATCH / ${rows.filter(r => r.match === 'NO-IWS').length} not in IWS index, of ${rows.length} races`);
