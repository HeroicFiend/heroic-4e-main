/**
 * Apply manual entries and direct SQL fixes to production.
 * Usage: DATABASE_URL="..." node scripts/prod-manual-entries.js
 */
const pg = require('pg');
const crypto = require('crypto');

const SOURCE = 'community/compendium-errors-doc';

async function insertManual(pool, internalId, name, category, opts) {
  const existing = await pool.query('SELECT id FROM entries WHERE name = $1 AND category = $2', [name, category]);
  if (existing.rows.length > 0) { console.log('  SKIP (exists):', name); return; }

  const id = crypto.randomUUID();
  await pool.query(
    `INSERT INTO entries (id, internal_id, name, category, tier, source_book, source_system, prereqs, description, fields, level, gold_cost)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [id, internalId, name, category, opts.tier || null, opts.source_book || null,
     'community/manual', opts.prereqs || null, opts.description || null,
     JSON.stringify(opts.jsonb || {}), opts.level || null, opts.gold_cost || null]
  );
  await pool.query(
    `INSERT INTO curation_patches (entry_id, category, field, original_value, patched_value, reason, confidence, patch_type, source_system, status, applied_at)
     VALUES ($1,$2,'name','',$3,$4,'high','one_off',$5,'applied',now())`,
    [id, category, name, 'Manual entry: ' + (opts.reason || 'missing from XML'), SOURCE]
  );
  console.log('  INSERTED:', name);
}

async function run() {
  const url = process.env.DATABASE_URL;
  if (!url) { console.error('DATABASE_URL required'); process.exit(1); }

  const pool = new pg.Pool({ connectionString: url });

  console.log('=== Applying manual entries ===');

  // Feats
  await insertManual(pool, 'ID_COMMUNITY_FEAT_JOUSTING_CHARGE', 'Jousting Charge', 'feat', {
    tier: 'Heroic', source_book: 'Dragon Magazine 401', prereqs: 'Mounted Combat feat',
    description: 'If you hit a target with a charge attack while you are mounted, you can push the target 1 square and then shift 1 square into the square the target vacated.',
    jsonb: { Tier: 'Heroic', Prerequisite: 'Mounted Combat feat', Benefit: 'If you hit a target with a charge attack while you are mounted, you can push the target 1 square and then shift 1 square into the square the target vacated.', 'Short Description': 'Push target 1 square on mounted charge and shift into vacated space' },
    reason: 'feat missing from XML (DR401:4)'
  });

  await insertManual(pool, 'ID_COMMUNITY_FEAT_IMPROVED_STEED_SILVER_DRAGON', 'Improved Steed (Silver Dragon)', 'feat', {
    tier: 'Epic', source_book: 'Dragon Magazine 393', prereqs: '21st level, call celestial steed power',
    description: 'When you use your call celestial steed power, you can choose to summon a celestial dragon mount instead of a celestial warhorse.',
    jsonb: { Tier: 'Epic', Prerequisite: '21st level, call celestial steed power', Benefit: 'When you use your call celestial steed power, you can choose to summon a celestial dragon mount instead of a celestial warhorse.', 'Short Description': 'Summon celestial silver dragon instead of warhorse' },
    reason: 'feat missing from XML (DR393)'
  });

  // Item
  await insertManual(pool, 'ID_COMMUNITY_ITEM_IMMUREMENT_STRIDENT_STATUARY', 'Immurement of the Strident Statuary', 'item', {
    tier: 'Epic', source_book: "Adventurer's Vault 2", level: 28, gold_cost: 85000,
    description: 'A finely appointed hall shimmers into existence, surrounding combatants with sentient statues that carry vicious swords.',
    jsonb: { Level: '28', Gold: '85000', Rarity: 'Rare', 'Magic Item Type': 'Consumable',
      Power: "Power (Consumable): Standard Action. You expend this immurement and change the terrain in a close blast 8 until the end of the encounter. Replace the terrain in the blast with the following terrain and effects.\r*: The platform is 1 square higher than the ground. Entering a platform square from the ground costs 1 extra square of movement.\r*: Healing effects used on you or your allies within the blast heal an additional 4d6 hit points.\r*: Your enemies' movement provokes opportunity attacks from the statues. Make an attack: +35 vs. AC; on a hit, the target takes 2d8 + 8 damage, and if the target is moving, it ends its movement.",
      Special: 'Using this item counts as a use of a magic item daily power.' },
    reason: 'item missing from XML (AV2:91)'
  });

  // Glossary
  await insertManual(pool, 'ID_COMMUNITY_GLOSSARY_MULTICLASSING_FEATS', 'Multiclassing Feats', 'glossary', {
    source_book: "Player's Handbook",
    description: "Multiclass feats allow you to dabble in class features and powers of another class. Each class has a class-specific multiclass feat that gives you access to features from that class.\r\rTwo restrictions: (1) You cannot take a multiclass feat for your own class. (2) Once you take a multiclass feat, you cannot take one for a different class.\r\rA character with a class-specific multiclass feat counts as a member of that class for the purpose of meeting prerequisites for feats and paragon paths.\r\rPower-Swap Feats: Novice Power, Acolyte Power, and Adept Power give access to powers from your multiclass class, replacing a power from your primary class.\r- Novice Power (4th level): Swap one encounter attack power for one of same level or lower from multiclass class.\r- Acolyte Power (8th level): Swap one utility power for one of same level or lower.\r- Adept Power (10th level): Swap one daily attack power for one of same level or lower.\r\rYou cannot use power-swap feats to replace paragon path or epic destiny powers.",
    jsonb: { 'Published In': "Player's Handbook, page(s) 208" },
    reason: 'glossary rules missing (PHB:208)'
  });

  // Class features
  const cfs = [
    { id: 'ID_COMMUNITY_CF_HYBRID_ASSASSIN_BONUS_SKILL', name: 'Hybrid Assassin Bonus Skill', src: 'Dragon Magazine 379', desc: 'Choose an extra trained skill from the Assassin class skill list.', sd: 'Choose an extra trained skill from the Assassin class skill list.', count: '1' },
    { id: 'ID_COMMUNITY_CF_HYBRID_BARD_BONUS_SKILL', name: 'Hybrid Bard Bonus Skill', src: "Player's Handbook 3", desc: 'Choose an extra trained skill from the Bard class skill list.', sd: 'Choose an extra trained skill from the Bard class skill list.', count: '1' },
    { id: 'ID_COMMUNITY_CF_HYBRID_RANGER_BONUS_SKILL', name: 'Hybrid Ranger Bonus Skill', src: "Player's Handbook 3", desc: 'Choose an extra trained skill from the Ranger class skill list.', sd: 'Choose an extra trained skill from the Ranger class skill list.', count: '1' },
    { id: 'ID_COMMUNITY_CF_HYBRID_ROGUE_BONUS_SKILLS', name: 'Hybrid Rogue Bonus Skills', src: "Player's Handbook 3", desc: 'Choose two extra trained skills from the Rogue class skill list.', sd: 'Choose two extra trained skills from the Rogue class skill list.', count: '2' },
    { id: 'ID_COMMUNITY_CF_HYBRID_VAMPIRE_HEALING_SURGES', name: 'Hybrid Vampire Healing Surges', src: 'Dragon Magazine 400', desc: "As a hybrid vampire, a character gains a total of two healing surges regardless of the class combined with vampire to create it or the character's Constitution modifier.", sd: 'Two healing surges total regardless of other class or Constitution modifier' },
    { id: 'ID_COMMUNITY_CF_FEY_BEAST_TAMER_ACTIONS', name: 'Fey Beast Tamer Companion Actions', src: 'Heroes of the Feywild', desc: "While a character is within 20 squares of the fey beast companion, it relies on their guidance. Standard: PC uses standard to command standard. Minor: PC uses standard to command minor. Move: Companion moves when PC moves. Free: No command needed. Triggered: PC takes same action type. Independent (20+ squares away or unconscious): acts on own. Defenses: Add PC level to all defenses.", sd: 'Fey beast companion action rules' },
    { id: 'ID_COMMUNITY_CF_WIZARD_CANTRIPS', name: 'Wizard Cantrips', src: "Player's Handbook", desc: "Wizards can choose from the following cantrips: Ghost Sound, Light, Mage Hand, Prestidigitation, Suggestion, Disrupt Undead, and Spook. Additional cantrips are available from specific Wizard builds (Arcanist, Mage, Bladesinger, Witch, Sha'ir).", sd: 'Available cantrips: Ghost Sound, Light, Mage Hand, Prestidigitation, Suggestion, Disrupt Undead, Spook' },
    { id: 'ID_COMMUNITY_CF_ETERNAL_TIDE_HYBRID', name: 'Eternal Tide (Hybrid)', src: 'Psionic Power', desc: 'Flurry of Blows: You gain the eternal tide flurry of blows power.', sd: 'Gain the eternal tide flurry of blows power' },
  ];

  for (const cf of cfs) {
    const jsonb = { Level: '1', 'Short Description': cf.sd };
    if (cf.count) jsonb['Extra Trained Skills'] = cf.count;
    await insertManual(pool, cf.id, cf.name, 'class-feature', {
      source_book: cf.src, description: cf.desc, jsonb,
      reason: 'missing class-feature (iws.mx verified)'
    });
  }

  // Direct SQL fixes
  console.log('\n=== Direct SQL fixes ===');

  // Name fix: Memories of WInd → Wind
  const { rows: [mwr] } = await pool.query("SELECT id FROM entries WHERE name='Memories of WInd and Rain' AND category='power'");
  if (mwr) {
    await pool.query('UPDATE entries SET name = $1 WHERE id = $2', ['Memories of Wind and Rain', mwr.id]);
    await pool.query(
      `INSERT INTO curation_patches (entry_id, category, field, original_value, patched_value, reason, confidence, patch_type, source_system, status, applied_at)
       VALUES ($1,'power','name','Memories of WInd and Rain','Memories of Wind and Rain','Fix capitalization','high','one_off',$2,'applied',now())`,
      [mwr.id, SOURCE]);
    console.log('  FIXED: Memories of Wind name');
  } else {
    console.log('  SKIP: Memories name already fixed');
  }

  // Unarmed Combatant curly quote fix
  const { rows: [uc] } = await pool.query("SELECT id, description FROM entries WHERE name='Unarmed Combatant' AND category='class-feature'");
  if (uc && uc.description && uc.description.includes('\u201cImplements\u201d')) {
    const newDesc = uc.description.replace('(see \u201cImplements\u201d below)', "Your monk unarmed strike can't be turned into a magic weapon");
    await pool.query('UPDATE entries SET description = $1 WHERE id = $2', [newDesc, uc.id]);
    await pool.query(
      `INSERT INTO curation_patches (entry_id, category, field, original_value, patched_value, reason, confidence, patch_type, source_system, status, applied_at)
       VALUES ($1,'class-feature','description','see Implements below','magic weapon restriction','Replace see-Implements with magic weapon text (PHB3:62)','high','one_off',$2,'applied',now())`,
      [uc.id, SOURCE]);
    console.log('  FIXED: Unarmed Combatant');
  } else {
    console.log('  SKIP: Unarmed Combatant already fixed');
  }

  // Sarifal Feywarden L10 utility options
  const { rows: [sf] } = await pool.query("SELECT id, description FROM entries WHERE name='Level 10 Sarifal Feywarden Feature'");
  if (sf && !sf.description.includes('blur')) {
    const addon = "\rWhen you gain a 10th-level utility power, the following powers are among your options: the wizard powers blur and mirror image, the shaman power spirits of the shadowed moon, and the warlock power warlock's leap. For the purpose of retraining, these powers follow the same rules as optional theme powers.";
    await pool.query('UPDATE entries SET description = $1 WHERE id = $2', [sf.description + addon, sf.id]);
    await pool.query(
      `INSERT INTO curation_patches (entry_id, category, field, original_value, patched_value, reason, confidence, patch_type, source_system, status, applied_at)
       VALUES ($1,'class-feature','description','','Added level 10 utility options','Missing utility options (DR405)','high','one_off',$2,'applied',now())`,
      [sf.id, SOURCE]);
    console.log('  FIXED: Sarifal Feywarden L10');
  } else {
    console.log('  SKIP: Sarifal Feywarden already fixed');
  }

  // Final count
  const { rows: [cnt] } = await pool.query("SELECT count(*) as c FROM curation_patches WHERE status='applied'");
  console.log('\nProd total applied patches:', cnt.c);

  await pool.end();
}

run().catch(err => { console.error(err); process.exit(1); });
