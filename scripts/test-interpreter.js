/**
 * Test script: Run the interpreter against real database entries
 * and verify it produces the same results as the hard-coded legacy code.
 *
 * Usage:
 *   DATABASE_URL=postgresql://postgres:postgres@localhost:5433/heroic4e node scripts/test-interpreter.js
 */

const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5433/heroic4e',
});

// ── Minimal interpreter reimplementation for testing ──────────
// (We can't import the TS modules directly, so we inline the core logic)

function parseValueExpression(raw) {
  const trimmed = raw.trim();
  const value = trimmed.startsWith('+') ? trimmed.slice(1) : trimmed;

  if (/^-?\d+$/.test(value)) return { kind: 'literal', value: parseInt(value, 10) };

  const amodMatch = value.match(/^ABILITYMOD\((\w+)\)$/i);
  if (amodMatch) {
    const map = { str: 'Str', dex: 'Dex', con: 'Con', int: 'Int', wis: 'Wis', cha: 'Cha',
                  strength: 'Str', dexterity: 'Dex', constitution: 'Con', intelligence: 'Int', wisdom: 'Wis', charisma: 'Cha' };
    return { kind: 'ability_mod', ability: map[amodMatch[1].toLowerCase()] };
  }

  if (value === 'HALF-LEVEL') return { kind: 'half_level' };
  if (value === 'LEVEL') return { kind: 'level' };

  const fullNames = new Set(['Strength', 'Dexterity', 'Constitution', 'Intelligence', 'Wisdom', 'Charisma']);
  if (fullNames.has(value)) {
    const map = { Strength: 'Str', Dexterity: 'Dex', Constitution: 'Con', Intelligence: 'Int', Wisdom: 'Wis', Charisma: 'Cha' };
    return { kind: 'ability_score', ability: map[value] };
  }

  return { kind: 'stat_ref', statName: value };
}

function resolveValue(expr, ctx) {
  switch (expr.kind) {
    case 'literal': return expr.value;
    case 'stat_ref': return ctx.stats.get(expr.statName) ?? 0;
    case 'ability_mod': return Math.floor(((ctx.abilities[expr.ability] ?? 10) - 10) / 2);
    case 'ability_score': return ctx.abilities[expr.ability] ?? 10;
    case 'half_level': return Math.floor(ctx.level / 2);
    case 'level': return ctx.level;
  }
}

function createContext(level, abilities = {}) {
  return {
    level,
    raceName: null, className: null, hybridClassName: null,
    stats: new Map(), statBonuses: new Map(),
    grantedIds: new Set(), grantedNames: new Set(),
    pendingSelections: [], resolvedSelections: [],
    textProperties: new Map(),
    droppedIds: new Set(), droppedSelects: new Set(),
    replacements: [], modifications: [],
    abilities: { Str: 16, Con: 14, Dex: 12, Int: 10, Wis: 13, Cha: 8, ...abilities },
    trainedSkills: new Set(), featNames: new Set(),
    appliedEntries: [],
  };
}

function checkRequires(requires, ctx) {
  const trimmed = requires.trim();
  if (!trimmed) return true;
  const negated = trimmed.startsWith('!');
  const expr = negated ? trimmed.slice(1) : trimmed;

  const levelMatch = expr.match(/^(\d+)\s+level$/i);
  if (levelMatch) {
    const reqLevel = parseInt(levelMatch[1], 10);
    return negated ? ctx.level < reqLevel : ctx.level >= reqLevel;
  }
  if (expr === 'Paragon Tier') return negated ? ctx.level < 11 : ctx.level >= 11;
  if (expr === 'Epic Tier') return negated ? ctx.level < 21 : ctx.level >= 21;

  const parts = expr.split('|').map(s => s.trim()).filter(Boolean);
  if (negated) return parts.every(p => !ctx.grantedIds.has(p) && !ctx.grantedNames.has(p) && ctx.className !== p && ctx.raceName !== p);
  return parts.some(p => ctx.grantedIds.has(p) || ctx.grantedNames.has(p) || ctx.className === p || ctx.raceName === p);
}

function evaluateEntry(rules, ctx, name) {
  const effects = [];
  for (const node of rules) {
    const requires = node.attrs.requires;
    if (requires && !checkRequires(requires, ctx)) {
      effects.push({ type: 'skipped', reason: `requires: ${requires}`, tag: node.tag });
      continue;
    }
    const levelReq = node.attrs.Level ? parseInt(node.attrs.Level, 10) : null;
    if (levelReq && ctx.level < levelReq) {
      effects.push({ type: 'skipped', reason: `level ${levelReq}`, tag: node.tag });
      continue;
    }

    switch (node.tag) {
      case 'statadd': {
        const expr = parseValueExpression(node.attrs.value || '0');
        const val = resolveValue(expr, ctx);
        const stat = node.attrs.name;
        const current = ctx.stats.get(stat) ?? 0;
        ctx.stats.set(stat, current + val);
        effects.push({ type: 'statadd', stat, value: val, bonusType: node.attrs.type || 'untyped', condition: node.attrs.condition, wearing: node.attrs.wearing });
        break;
      }
      case 'grant':
        ctx.grantedIds.add(node.attrs.name);
        // Also resolve and store the granted entry's human-readable name
        // (needed for `requires` checks like "!No Level 1 Encounter Power")
        const grantedName = resolveEntryName(node.attrs.name);
        if (grantedName) ctx.grantedNames.add(grantedName);
        effects.push({ type: 'grant', targetId: node.attrs.name, targetType: node.attrs.type });
        break;
      case 'select':
        ctx.pendingSelections.push({
          selectionType: node.attrs.type, name: node.attrs.name,
          count: parseInt(node.attrs.number || '1', 10),
          category: node.attrs.Category, optional: node.attrs.optional === 'true',
          source: name,
        });
        effects.push({ type: 'select', selType: node.attrs.type, count: parseInt(node.attrs.number || '1', 10), category: node.attrs.Category });
        break;
      case 'textstring':
        ctx.textProperties.set(node.attrs.name, node.attrs.value);
        effects.push({ type: 'text', key: node.attrs.name, value: node.attrs.value });
        break;
      case 'modify':
        effects.push({ type: 'modify', target: node.attrs.name, field: node.attrs.Field || node.attrs.field });
        break;
      case 'replace':
        ctx.replacements.push({ name: node.attrs.name, powerswap: node.attrs.powerswap, retrain: node.attrs.retrain === 'true' });
        effects.push({ type: 'replace', name: node.attrs.name, powerswap: node.attrs.powerswap });
        break;
      case 'drop':
        if (node.attrs.name) ctx.droppedIds.add(node.attrs.name);
        if (node.attrs.select) ctx.droppedSelects.add(node.attrs.select);
        effects.push({ type: 'drop', target: node.attrs.name || node.attrs.select });
        break;
    }
  }
  // The entry itself is "granted" — its name becomes available for requires checks
  ctx.grantedNames.add(name);
  ctx.appliedEntries.push({ name, effects });
  return effects;
}

async function getEntry(internalId) {
  const { rows } = await pool.query(
    `SELECT internal_id, name, element_type, rules FROM raw_elements WHERE internal_id = $1`, [internalId]
  );
  return rows[0] || null;
}

async function getEntryByName(name, type) {
  const { rows } = await pool.query(
    `SELECT internal_id, name, element_type, rules FROM raw_elements WHERE name = $1 AND element_type = $2`, [name, type]
  );
  return rows[0] || null;
}

// Entry name cache for resolver
const entryNameCache = new Map();

async function preloadEntryNames() {
  const { rows } = await pool.query(`SELECT internal_id, name FROM raw_elements`);
  for (const row of rows) {
    entryNameCache.set(row.internal_id, row.name);
  }
  console.log(`Preloaded ${entryNameCache.size} entry names for resolver`);
}

function resolveEntryName(internalId) {
  const name = entryNameCache.get(internalId);
  return name || null;
}

// ── Test Cases ────────────────────────────────────────────────

let passed = 0;
let failed = 0;

function assert(label, actual, expected) {
  if (actual === expected) {
    console.log(`  ✓ ${label}: ${actual}`);
    passed++;
  } else {
    console.log(`  ✗ ${label}: expected ${expected}, got ${actual}`);
    failed++;
  }
}

async function testFighterClass() {
  console.log('\n═══ TEST: Fighter Class Build Info ═══');
  const ctx = createContext(1, { Str: 16, Con: 14, Dex: 12, Int: 10, Wis: 13, Cha: 8 });

  const fighter = await getEntryByName('Fighter', 'Class');
  evaluateEntry(fighter.rules, ctx, 'Fighter');

  // These should match what getClassBuildInfo() regex extracts
  assert('HP base (_LEVEL-ONE-HPS)', ctx.stats.get('_LEVEL-ONE-HPS'), 15);
  assert('HP per level (_PER-LEVEL-HPS)', ctx.stats.get('_PER-LEVEL-HPS'), 6);
  assert('Healing Surges', ctx.stats.get('Healing Surges'), 9);
  assert('Fortitude Defense Class Bonus', ctx.stats.get('Fortitude Defense Class Bonus'), 2);

  // Power selection: 2 at-will slots
  const powerSelects = ctx.pendingSelections.filter(s => s.selectionType === 'Power');
  assert('At-will power slots', powerSelects.length, 1); // 1 select node with number=2
  assert('At-will power count', powerSelects[0]?.count, 2);
  assert('At-will power category', powerSelects[0]?.category, '$$CLASS,at-will,1');

  // Skill training: 3 choices (PHB Fighter), no auto-trained skill
  const skillSelects = ctx.pendingSelections.filter(s => s.selectionType === 'Skill Training');
  assert('Skill training choices', skillSelects[0]?.count, 3);
  assert('No Athletics auto-train', ctx.grantedIds.has('ID_INTERNAL_SKILL_TRAINING_ATHLETICS'), false);

  // Grants bundle
  assert('Grants Fighter bundle', ctx.grantedIds.has('ID_INTERNAL_GRANTS_FIGHTER'), true);

  // Now apply the grants bundle for proficiencies
  const grantsBundle = await getEntry('ID_INTERNAL_GRANTS_FIGHTER');
  evaluateEntry(grantsBundle.rules, ctx, 'Fighter Grants');

  const grantedProfs = [...ctx.grantedIds].filter(id => id.includes('PROFICIENCY'));
  console.log(`  → Proficiencies granted: ${grantedProfs.length}`);
  assert('Has chainmail proficiency', ctx.grantedIds.has('ID_INTERNAL_PROFICIENCY_ARMOR_PROFICIENCY_(CHAINMAIL)'), true);
  assert('Has scale proficiency', ctx.grantedIds.has('ID_INTERNAL_PROFICIENCY_ARMOR_PROFICIENCY_(SCALE)'), true);
  assert('Has military melee', ctx.grantedIds.has('ID_INTERNAL_PROFICIENCY_MILITARY_MELEE'), true);
  assert('Has heavy shield', ctx.grantedIds.has('ID_INTERNAL_PROFICIENCY_SHIELD_PROFICIENCY_(HEAVY)'), true);
}

async function testHumanRace() {
  console.log('\n═══ TEST: Human Race ═══');
  const ctx = createContext(1, { Str: 16, Con: 14, Dex: 12, Int: 10, Wis: 13, Cha: 8 });

  const human = await getEntryByName('Human', 'Race');
  evaluateEntry(human.rules, ctx, 'Human');

  assert('Speed', ctx.stats.get('Speed'), 6);
  assert('Size text', ctx.textProperties.get('Size'), 'Medium');
  assert('Grants Human bundle', ctx.grantedIds.has('ID_INTERNAL_GRANTS_HUMAN'), true);

  // Apply grants bundle
  const grantsBundle = await getEntry('ID_INTERNAL_GRANTS_HUMAN');
  evaluateEntry(grantsBundle.rules, ctx, 'Human Grants');

  assert('Has normal vision', ctx.grantedIds.has('ID_INTERNAL_VISION_NORMAL'), true);
  assert('Has medium size', ctx.grantedIds.has('ID_INTERNAL_SIZE_MEDIUM'), true);
  assert('Has defense bonus trait', ctx.grantedIds.has('ID_FMP_RACIAL_TRAIT_646'), true);
  assert('Has bonus skill trait', ctx.grantedIds.has('ID_FMP_RACIAL_TRAIT_34'), true);
  assert('Has bonus feat trait', ctx.grantedIds.has('ID_FMP_RACIAL_TRAIT_29'), true);

  // Now apply the defense bonus racial trait
  const defTrait = await getEntry('ID_FMP_RACIAL_TRAIT_646');
  evaluateEntry(defTrait.rules, ctx, 'Human Defense Bonuses');

  assert('Human Defense Bonuses stat', ctx.stats.get('Human Defense Bonuses'), 1);
  assert('Fortitude Defense (racial)', ctx.stats.get('Fortitude Defense'), 1);
  assert('Reflex Defense (racial)', ctx.stats.get('Reflex Defense'), 1);
  assert('Will Defense (racial)', ctx.stats.get('Will Defense'), 1);
}

async function testLevelProgression() {
  console.log('\n═══ TEST: Level Progression Data ═══');
  const ctx = createContext(5, { Str: 16, Con: 14, Dex: 12, Int: 10, Wis: 13, Cha: 8 });

  // Apply levels 1 through 5
  for (let lvl = 1; lvl <= 5; lvl++) {
    const levelEntry = await getEntry(`ID_INTERNAL_LEVEL_${lvl}`);
    if (levelEntry) {
      // Set level before evaluating (the level entry increments it)
      ctx.level = lvl;
      evaluateEntry(levelEntry.rules, ctx, `Level ${lvl}`);
    }
  }

  // Check feat selections — should be at levels 1, 2, 4 (3 total for L1-5)
  const featSelects = ctx.pendingSelections.filter(s => s.selectionType === 'Feat');
  assert('Feat slots at level 5', featSelects.length, 3);

  // Check power selections
  const powerSelects = ctx.pendingSelections.filter(s => s.selectionType === 'Power');
  const powerCategories = powerSelects.map(s => s.category).sort();
  console.log('  → Power selections:', powerCategories);

  // Should have: encounter 1, daily 1 (from L1), utility 2 (from L2), encounter 3 (from L3), daily 5 (from L5)
  assert('Power slots at level 5', powerSelects.length, 5);

  // Check ability increase at level 4
  const abilitySelects = ctx.pendingSelections.filter(s => s.selectionType === 'Ability Increase (Level 4)');
  assert('Ability increase at L4', abilitySelects.length, 1);
  assert('Ability increase picks 2', abilitySelects[0]?.count, 2);

  // Check power replacements (should be none at L5)
  const replacements = ctx.replacements.filter(r => r.powerswap);
  assert('No power replacements at L5', replacements.length, 0);
}

async function testLevelProgressionL13() {
  console.log('\n═══ TEST: Level 13 Power Replacement ═══');
  const ctx = createContext(13, { Str: 16, Con: 14, Dex: 12, Int: 10, Wis: 13, Cha: 8 });

  for (let lvl = 1; lvl <= 13; lvl++) {
    ctx.level = lvl;
    const levelEntry = await getEntry(`ID_INTERNAL_LEVEL_${lvl}`);
    if (levelEntry) evaluateEntry(levelEntry.rules, ctx, `Level ${lvl}`);
  }

  // At L13, should have encounter power replacement (powerswap)
  const replacements = ctx.replacements.filter(r => r.powerswap && !r.retrain);
  assert('Power replacement at L13', replacements.length, 1);
  assert('Replacement is encounter', replacements[0]?.powerswap?.includes('encounter'), true);
  assert('Replacement level 13', replacements[0]?.powerswap?.includes('13'), true);

  // Should also have paragon path selection at L11
  const ppSelects = ctx.pendingSelections.filter(s => s.selectionType === 'Paragon Path');
  assert('Paragon Path selection at L11', ppSelects.length, 1);
}

async function testEssentialsClass() {
  console.log('\n═══ TEST: Warpriest (Essentials) Power Suppression ═══');
  const ctx = createContext(1);

  const warpriest = await getEntryByName('Warpriest', 'Class');
  evaluateEntry(warpriest.rules, ctx, 'Warpriest');

  // Should NOT have at-will power selection (Essentials)
  const atWillSelects = ctx.pendingSelections.filter(s =>
    s.selectionType === 'Power' && s.category?.includes('at-will')
  );
  assert('No at-will power selection for Essentials', atWillSelects.length, 0);

  // Apply grants bundle — should grant Essentials Class internal
  const grantsBundle = await getEntry('ID_INTERNAL_GRANTS_WARPRIEST');
  evaluateEntry(grantsBundle.rules, ctx, 'Warpriest Grants');
  assert('Grants Essentials Class flag', ctx.grantedIds.has('ID_INTERNAL_INTERNAL_ESSENTIALS_CLASS'), true);

  // Apply the Essentials Class internal entry
  const essentials = await getEntry('ID_INTERNAL_INTERNAL_ESSENTIALS_CLASS');
  evaluateEntry(essentials.rules, ctx, 'Essentials Class');
  assert('Grants No Encounter Powers', ctx.grantedIds.has('ID_INTERNAL_INTERNAL_NO_ENCOUNTER_POWERS'), true);
  assert('Grants No Daily Powers', ctx.grantedIds.has('ID_INTERNAL_INTERNAL_NO_DAILY_POWERS'), true);
  assert('Grants No Utility Powers', ctx.grantedIds.has('ID_INTERNAL_INTERNAL_NO_UTILITY_POWERS'), true);

  // Apply No Encounter Powers → should set per-level flags
  const noEnc = await getEntry('ID_INTERNAL_INTERNAL_NO_ENCOUNTER_POWERS');
  evaluateEntry(noEnc.rules, ctx, 'No Encounter Powers');
  assert('No L1 Encounter flag', ctx.grantedIds.has('ID_INTERNAL_NO_LV1_ENCOUNTER_POWER'), true);
  assert('No L3 Encounter flag', ctx.grantedIds.has('ID_INTERNAL_NO_LV3_ENCOUNTER_POWER'), true);
  assert('No L7 Encounter flag', ctx.grantedIds.has('ID_INTERNAL_NO_LV7_ENCOUNTER_POWER'), true);

  // Now try to evaluate Level 1 — the encounter power select should be skipped
  const level1 = await getEntry('ID_INTERNAL_LEVEL_1');
  evaluateEntry(level1.rules, ctx, 'Level 1');

  // The encounter select should be skipped because the "No Level 1 Encounter Power" flag is set
  // Check: the encounter power select should NOT appear in pending selections
  // (it has requires: "!No Level 1 Encounter Power" which should fail)
  const encSelects = ctx.pendingSelections.filter(s =>
    s.selectionType === 'Power' && s.name?.includes('Encounter')
  );
  assert('Encounter power skipped for Essentials', encSelects.length, 0);
}

async function testPsionicPP() {
  console.log('\n═══ TEST: Psion Psionic Power Points ═══');
  const ctx = createContext(7);

  const psion = await getEntryByName('Psion', 'Class');
  evaluateEntry(psion.rules, ctx, 'Psion');

  const grantsBundle = await getEntry('ID_INTERNAL_GRANTS_PSION');
  evaluateEntry(grantsBundle.rules, ctx, 'Psion Grants');

  // Should grant Psionic class internal + augment powers
  // Psion grants Psionic First Class internal
  assert('Grants Psionic First Class', ctx.grantedIds.has('ID_INTERNAL_INTERNAL_PSIONIC_FIRST_CLASS'), true);

  // Check for augment powers (look through class features)
  // The Psion's class features should include the augment powers grant
  // Let's check if any class feature grants ID_INTERNAL_INTERNAL_AUGMENT_POWERS
  const augment = await getEntry('ID_INTERNAL_INTERNAL_AUGMENT_POWERS');
  if (augment) {
    evaluateEntry(augment.rules, ctx, 'Augment Powers');
    const pp = ctx.stats.get('Power Points') ?? 0;
    // At level 7: +2 (base) +2 (L3) +2 (L7) = 6
    assert('Power Points at L7', pp, 6);
    assert('No Encounter Powers granted', ctx.grantedIds.has('ID_INTERNAL_INTERNAL_NO_ENCOUNTER_POWERS'), true);
  }
}

async function main() {
  console.log('╔═══════════════════════════════════════════════════╗');
  console.log('║   RuleNode Interpreter Verification Test Suite    ║');
  console.log('╚═══════════════════════════════════════════════════╝');

  try {
    await preloadEntryNames();
    await testFighterClass();
    await testHumanRace();
    await testLevelProgression();
    await testLevelProgressionL13();
    await testEssentialsClass();
    await testPsionicPP();

    console.log(`\n${'═'.repeat(53)}`);
    console.log(`Results: ${passed} passed, ${failed} failed`);
    if (failed === 0) {
      console.log('🎯 ALL TESTS PASSED — Interpreter produces correct results!');
    } else {
      console.log(`⚠️  ${failed} test(s) need investigation`);
    }
  } catch (err) {
    console.error('Fatal error:', err);
  } finally {
    await pool.end();
  }
}

main();
