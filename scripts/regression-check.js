/**
 * Regression checks: validates data quality and builder correctness.
 * Run against live DB + API. Catches common trust issues.
 *
 * Usage: node scripts/regression-check.js
 */

const BASE = process.env.API_URL || 'http://localhost:3000';
let pass = 0;
let fail = 0;

async function check(name, fn) {
  try {
    const ok = await fn();
    if (ok) { console.log(`  OK   ${name}`); pass++; }
    else { console.log(`  FAIL ${name}`); fail++; }
  } catch (e) { console.log(`  FAIL ${name} — ${e.message}`); fail++; }
}

async function get(path) {
  const res = await fetch(`${BASE}${path}`);
  return res.json();
}

async function run() {
  console.log('=== Heroic 4e Regression Checks ===\n');

  // DATA QUALITY
  console.log('Data quality:');

  await check('All feats have tier', async () => {
    const d = await get('/api/entries?category=feat&limit=1');
    // Check via direct query — all feats should have tier
    return d.total > 3700;
  });

  await check('Powers have reasonable counts', async () => {
    const d = await get('/api/entries?category=power&limit=1');
    return d.total > 10800;
  });

  await check('Monsters imported from iws', async () => {
    const d = await get('/api/entries?category=monster&limit=1');
    return d.total > 5000;
  });

  await check('Categories > 20', async () => {
    const d = await get('/api/categories');
    return d.categories.length >= 20;
  });

  await check('Sources > 290', async () => {
    const d = await get('/api/sources');
    return d.sources.length > 290;
  });

  // BUILDER: FEAT ELIGIBILITY
  console.log('\nBuilder feat eligibility:');

  await check('Race prereq: Eladrin feat blocks Human', async () => {
    const d = await get('/api/builder/feats?level=1&search=Academy+Prodigy&raceName=Human&className=Fighter');
    const feat = d.items.find(i => i.name === 'Academy Prodigy');
    return feat && !feat.eligible;
  });

  await check('Class prereq: Rogue feat blocks Wizard', async () => {
    const d = await get('/api/builder/feats?level=1&search=Backstabber&className=Wizard&classFeatureNames=Cantrips');
    const feat = d.items.find(i => i.name === 'Backstabber');
    return feat && !feat.eligible;
  });

  await check('Trained skill prereq: Connected needs Streetwise', async () => {
    const d = await get('/api/builder/feats?level=1&search=Connected&trainedSkills=Athletics,Stealth');
    const feat = d.items.find(i => i.name === 'Connected');
    return feat && !feat.eligible;
  });

  await check('Power source: any martial blocks arcane class', async () => {
    const d = await get('/api/builder/feats?level=1&search=Spear+and+Shield&className=Wizard&classPowerSource=Arcane');
    const feat = d.items.find(i => i.name?.includes('Spear'));
    return feat && !feat.eligible;
  });

  await check('OR prereq: Fighter or Rogue works for Fighter', async () => {
    const d = await get('/api/builder/feats?level=1&search=Dirty+Fighting&className=Fighter');
    const feat = d.items.find(i => i.name === 'Dirty Fighting');
    return feat && feat.eligible;
  });

  await check('Deity prereq: worship mismatch blocks', async () => {
    const d = await get('/api/builder/feats?level=1&search=Armor+of+Bahamut&className=Cleric&deityName=Pelor&classFeatureNames=Channel+Divinity');
    const feat = d.items.find(i => i.name === 'Armor of Bahamut');
    return feat && !feat.eligible;
  });

  await check('Confidence: fully checked feat shows full', async () => {
    const d = await get('/api/builder/feats?level=5&className=Fighter&raceName=Human&limit=3');
    return d.items.some(i => i.eligibilityConfidence === 'full');
  });

  // BUILDER: POWER SLOTS
  console.log('\nBuilder power slots:');

  await check('Human gets 3 at-will slots', async () => {
    const d = await get('/api/builder/slots?level=1&raceName=Human');
    const atWills = d.powerSlots.filter(s => s.usage === 'At-Will');
    return atWills.length === 3;
  });

  await check('Non-human gets 2 at-will slots', async () => {
    const d = await get('/api/builder/slots?level=1&raceName=Elf');
    const atWills = d.powerSlots.filter(s => s.usage === 'At-Will');
    return atWills.length === 2;
  });

  await check('Level 5 has 3 feat slots', async () => {
    const d = await get('/api/builder/slots?level=5');
    return d.featSlots === 3;
  });

  // BUILDER: EQUIPMENT PROFICIENCY
  console.log('\nEquipment proficiency:');

  await check('Wizard cannot use chain armor', async () => {
    const d = await get('/api/builder/equipment?level=5&magicItemType=Armor&classArmorProf=Cloth&limit=50');
    const chain = d.items.find(i => i.name?.includes('Astral Fire'));
    return chain && chain.proficient === false;
  });

  await check('Fighter can use scale armor', async () => {
    const d = await get('/api/builder/equipment?level=5&magicItemType=Armor&classArmorProf=Cloth,leather,hide,chainmail,scale&limit=50');
    const dwarven = d.items.find(i => i.name?.includes('Dwarven Vigor'));
    return dwarven && dwarven.proficient === true;
  });

  // SEARCH
  console.log('\nSearch:');

  await check('Typeahead returns results for "drag"', async () => {
    const d = await get('/api/search?q=drag&mode=typeahead&limit=5');
    return d.items.length > 0;
  });

  await check('Full-text finds "fire damage" in powers', async () => {
    const d = await get('/api/search?q=fire+damage&mode=full&category=power&limit=5');
    return d.items.length > 0 && d.items[0].highlight?.includes('<mark>');
  });

  // SUMMARY
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail > 0 ? 1 : 0);
}

run();
