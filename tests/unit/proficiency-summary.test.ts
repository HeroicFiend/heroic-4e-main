/**
 * Printed proficiency lists (D&D Discord): "The printout … lists a
 * huge variety of proficiencies which are best expressed by the Simple Melee,
 * Military Melee, Simple Ranged, Military Ranged etc… So a pure Rogue PC
 * might list 'Weapon Proficiencies: Dagger, hand crossbow, short sword,
 * shuriken, sling' but a Hybrid Rogue|Fighter would list 'Weapon
 * Proficiencies: Simple melee, military melee, simple ranged, military
 * ranged, shuriken'."
 *
 * The category→weapons relationship comes from the real rules corpus
 * (tests/data/scaffolding.json — the same entries the client loads), so this
 * test fails if the data ever stops expanding categories the way the
 * collapse assumes.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  summarizeProficiencies, proficiencyLabel, type ProficiencyEntry,
} from '../../packages/client/src/utils/proficiencySummary.js';

interface Scaffold { internalId: string; name: string; elementType?: string; rules?: Array<{ tag: string; attrs?: Record<string, string> }> }
const scaffolding: Scaffold[] = JSON.parse(
  readFileSync(new URL('../data/scaffolding.json', import.meta.url), 'utf8')).entries;
const nameMap: Record<string, string> = JSON.parse(
  readFileSync(new URL('../data/name-map.json', import.meta.url), 'utf8')).map;

/** The same map the store builds: proficiency id → the proficiency ids it grants. */
const umbrellas = new Map<string, string[]>();
for (const e of scaffolding) {
  if (!e.internalId?.includes('PROFICIENCY')) continue;
  const kids = (e.rules ?? [])
    .filter(r => r.tag === 'grant' && String(r.attrs?.name ?? '').includes('PROFICIENCY'))
    .map(r => String(r.attrs!.name));
  if (kids.length > 0) umbrellas.set(e.internalId, kids);
}

const SIMPLE_MELEE = 'ID_INTERNAL_PROFICIENCY_SIMPLE_MELEE';
const MILITARY_MELEE = 'ID_INTERNAL_PROFICIENCY_MILITARY_MELEE';
const SIMPLE_RANGED = 'ID_INTERNAL_PROFICIENCY_SIMPLE_RANGED';
const MILITARY_RANGED = 'ID_INTERNAL_PROFICIENCY_MILITARY_RANGED';
const W = (weapon: string) => `ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(${weapon})`;
const A = (armor: string) => `ID_INTERNAL_PROFICIENCY_ARMOR_PROFICIENCY_(${armor})`;

function entries(...ids: string[]): ProficiencyEntry[] {
  const seen = new Set<string>();
  const out: ProficiencyEntry[] = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    const name = nameMap[id];
    assert.ok(name, `corpus has no name for ${id}`);
    out.push({ id, name });
  }
  return out;
}

/** A category grant lands with every weapon it covers — that is why the raw
 *  list runs to 70-odd entries. */
function withChildren(...ids: string[]): string[] {
  return ids.flatMap(id => [id, ...(umbrellas.get(id) ?? [])]);
}

test('the corpus still expands the four weapon categories', () => {
  for (const cat of [SIMPLE_MELEE, MILITARY_MELEE, SIMPLE_RANGED, MILITARY_RANGED]) {
    assert.ok((umbrellas.get(cat)?.length ?? 0) > 0, `${cat} grants nothing`);
  }
  assert.ok(!umbrellas.has(W('SHURIKEN')), 'shuriken is not a category');
  // Shuriken is a superior weapon — no category may claim it.
  for (const cat of [SIMPLE_MELEE, MILITARY_MELEE, SIMPLE_RANGED, MILITARY_RANGED]) {
    assert.ok(!umbrellas.get(cat)!.includes(W('SHURIKEN')), `${cat} must not cover shuriken`);
  }
});

test('Fighter: four categories replace all 70-odd weapon grants', () => {
  const raw = entries(
    A('CLOTH'), A('LEATHER'), A('HIDE'), A('CHAINMAIL'), A('SCALE'),
    'ID_INTERNAL_PROFICIENCY_SHIELD_PROFICIENCY_(HEAVY)',
    'ID_INTERNAL_PROFICIENCY_SHIELD_PROFICIENCY_(LIGHT)',
    ...withChildren(SIMPLE_MELEE, MILITARY_MELEE, SIMPLE_RANGED, MILITARY_RANGED),
  );
  assert.ok(raw.length > 60, `sanity: the raw grant list is the firehose (${raw.length})`);
  const s = summarizeProficiencies(raw, umbrellas);
  assert.equal(s.weapons.join(', '), 'Simple melee, military melee, simple ranged, military ranged');
  assert.equal(s.armor.join(', '), 'Cloth, leather, hide, chainmail, scale, heavy shield, light shield');
  assert.equal(s.raw.length, raw.length, 'the uncollapsed list stays available');
});

test('Rogue: no category, so every named weapon survives (a user\'s example)', () => {
  const s = summarizeProficiencies(entries(
    A('CLOTH'), A('LEATHER'),
    W('DAGGER'), W('HAND_CROSSBOW'), W('SHORT_SWORD'), W('SHURIKEN'), W('SLING'),
  ), umbrellas);
  assert.equal(s.weapons.join(', '), 'Dagger, hand crossbow, short sword, shuriken, sling');
  assert.equal(s.armor.join(', '), 'Cloth, leather');
});

test('Hybrid Rogue|Fighter: categories lead, shuriken survives (a user\'s example)', () => {
  const s = summarizeProficiencies(entries(
    A('CLOTH'), A('LEATHER'),
    // the Rogue half arrives first, weapon by weapon
    W('DAGGER'), W('HAND_CROSSBOW'), W('SHORT_SWORD'), W('SHURIKEN'), W('SLING'),
    ...withChildren(SIMPLE_MELEE, MILITARY_MELEE, SIMPLE_RANGED, MILITARY_RANGED),
  ), umbrellas);
  assert.equal(s.weapons.join(', '),
    'Simple melee, military melee, simple ranged, military ranged, shuriken');
});

test('Cleric: only the two simple categories collapse; holy symbol files as an implement', () => {
  const s = summarizeProficiencies(entries(
    A('CLOTH'), A('LEATHER'), A('HIDE'), A('CHAINMAIL'),
    ...withChildren(SIMPLE_MELEE, SIMPLE_RANGED),
    'ID_INTERNAL_PROFICIENCY_IMPLEMENT_PROFICIENCY_(HOLY_SYMBOL)',
  ), umbrellas);
  assert.equal(s.weapons.join(', '), 'Simple melee, simple ranged');
  assert.equal(s.implements.join(', '), 'Holy symbol');
});

test('Wizard: implements split out, weapons stay named', () => {
  const s = summarizeProficiencies(entries(
    A('CLOTH'), W('DAGGER'), W('QUARTERSTAFF'),
    'ID_INTERNAL_PROFICIENCY_IMPLEMENT_PROFICIENCY_(ORB)',
    'ID_INTERNAL_PROFICIENCY_IMPLEMENT_PROFICIENCY_(STAFF)',
    'ID_INTERNAL_PROFICIENCY_IMPLEMENT_PROFICIENCY_(WAND)',
    'ID_INTERNAL_PROFICIENCY_IMPLEMENT_PROFICIENCY_(TOME)',
  ), umbrellas);
  assert.equal(s.armor.join(', '), 'Cloth');
  assert.equal(s.weapons.join(', '), 'Dagger, quarterstaff');
  assert.equal(s.implements.join(', '), 'Orb, staff, wand, tome');
});

test('a feat proficiency the category already covers is absorbed; one it does not is kept', () => {
  const fighter = withChildren(SIMPLE_MELEE, MILITARY_MELEE);
  const covered = summarizeProficiencies(
    entries(...fighter, W('LONGSWORD')), umbrellas);
  assert.equal(covered.weapons.join(', '), 'Simple melee, military melee');
  const superior = summarizeProficiencies(
    entries(...fighter, W('BASTARD_SWORD')), umbrellas);
  assert.equal(superior.weapons.join(', '), 'Simple melee, military melee, bastard sword');
});

test('names, not ids, decide duplicates; an armor-named weapon stays a weapon', () => {
  const s = summarizeProficiencies([
    { id: 'ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(FERAL_ARMOR_CLAW)', name: 'Weapon Proficiency (Feral Armor Claw)' },
    { id: null, name: 'Weapon Proficiency (Feral Armor Claw)' },
    { id: null, name: 'Armor Proficiency (Cloth)' },
  ], umbrellas);
  assert.deepEqual(s.weapons, ['Feral armor claw']);
  assert.deepEqual(s.armor, ['Cloth']);
});

test('label stripping keeps nested parentheses and hand-written text', () => {
  assert.equal(proficiencyLabel('Weapon Proficiency (Dragontooth Shield (heroic tier))'),
    'dragontooth shield (heroic tier)');
  assert.equal(proficiencyLabel('Shield Proficiency (Light)'), 'light shield');
  assert.equal(proficiencyLabel('Simple Melee'), 'simple melee');
  assert.equal(proficiencyLabel('Whatever the DM said'), 'whatever the dm said');
});

test('a self-referential umbrella cannot hang the collapse', () => {
  const loop = new Map<string, string[]>([['A', ['B']], ['B', ['A', 'C']]]);
  const s = summarizeProficiencies(
    [{ id: 'A', name: 'Alpha' }, { id: 'B', name: 'Beta' }, { id: 'C', name: 'Gamma' }], loop);
  assert.deepEqual(s.weapons, ['Alpha']);
});
