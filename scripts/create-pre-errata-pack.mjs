/**
 * Create the site-curated "Pre-Errata Classics" homebrew pack.
 *
 * Holds faithful pre-errata versions of famously rewritten official powers,
 * every entry name suffixed "(Pre-Errata)" so builder pickers label them
 * unambiguously. Owned by HeroicFiend; public; users opt in by subscribing.
 *
 * Idempotent: skips creation if a pack with this owner+name already exists;
 * per-entry, skips entries whose name already exists in the pack (so new
 * pre-errata entries can be appended to ENTRIES later and re-run).
 *
 * Usage: node scripts/create-pre-errata-pack.mjs          (ADC credentials)
 */
import { requireProjectId } from './lib/site-settings.mjs';
import admin from 'firebase-admin';
import { siteOwnerUid } from './lib/site-owner.mjs';

const OWNER_USERNAME = 'HeroicFiend';
const PACK_NAME = 'Pre-Errata Classics';

admin.initializeApp({
  credential: process.env.FIREBASE_SERVICE_ACCOUNT_KEY
    ? admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_KEY))
    : admin.credential.applicationDefault(),
  projectId: requireProjectId('create-pre-errata-pack'),
});
const db = admin.firestore();
const FieldValue = admin.firestore.FieldValue;
// The pack belongs to the site owner: the id comes from meta/site (scripts/lib/site-owner.mjs).
const OWNER_UID = await siteOwnerUid(db);

/** Faithful pre-errata texts. Add new entries here and re-run.
 *  RULE: only text verified against an original printing goes in. */
const ENTRIES = [
  {
    name: 'Magic Missile (Pre-Errata)',
    category: 'power',
    level: 1,
    tier: 'heroic',
    keywords: ['Arcane', 'Force', 'Implement'],
    actionType: 'Standard Action',
    powerUsage: 'At-Will',
    powerType: 'Attack',
    attackType: 'Ranged',
    className: 'Wizard',
    displayText: 'Wizard Attack 1',
    magicItemType: null,
    rarity: null,
    itemSlot: null,
    goldCost: null,
    shortDescription:
      "The original 2008 Player's Handbook version — an attack roll for 2d4 + Int force damage. WotC's July 2010 errata replaced it with the auto-hit version; use whichever your table prefers.",
    printPrereqs: null,
    flavor: 'You launch a silvery bolt of force at an enemy.',
    fields: {
      'Power Usage': 'At-Will',
      'Action Type': 'Standard Action',
      'Attack Type': 'Ranged 20',
      'Keywords': 'Arcane, Force, Implement',
      'Display': 'Wizard Attack 1',
      'Target': 'One creature',
      'Attack': 'Intelligence vs. Reflex',
      'Hit': '2d4 + Intelligence modifier force damage. Increase damage to 4d4 + Intelligence modifier at 21st level.',
      'Special':
        'This power counts as a ranged basic attack. When a power allows you to make a ranged basic attack, you can use this power.',
    },
    description:
      "Magic Missile — Wizard Attack 1 (original 2008 Player's Handbook printing, page 159).\n\n" +
      'At-Will ✦ Arcane, Force, Implement\n' +
      'Standard Action — Ranged 20\n' +
      'Target: One creature\n' +
      'Attack: Intelligence vs. Reflex\n' +
      'Hit: 2d4 + Intelligence modifier force damage.\n' +
      'Increase damage to 4d4 + Intelligence modifier at 21st level.\n' +
      'Special: This power counts as a ranged basic attack. When a power allows you to make a ranged basic attack, you can use this power.\n\n' +
      'This is the pre-errata version. The July 2010 update rewrote Magic Missile to automatically hit for 2 + Intelligence modifier force damage; the official compendium entry carries that updated text.',
    rulesText: null,
  },
];

async function main() {
  // Find or create the pack
  const existing = await db
    .collection('homebrewPacks')
    .where('ownerUid', '==', OWNER_UID)
    .where('name', '==', PACK_NAME)
    .limit(1)
    .get();

  let packRef;
  if (!existing.empty) {
    packRef = existing.docs[0].ref;
    console.log('Pack exists:', packRef.id);
  } else {
    packRef = db.collection('homebrewPacks').doc();
    await packRef.set({
      ownerUid: OWNER_UID,
      ownerUsername: OWNER_USERNAME,
      name: PACK_NAME,
      description:
        'Official powers as originally printed, before WotC errata rewrote them. ' +
        'Every entry is clearly labeled "(Pre-Errata)" and appears alongside the errata version in the builder. ' +
        'Subscribe if your table prefers the classics — starting with the original attack-roll Magic Missile. ' +
        'More pre-errata favorites will be added as they are verified against original printings.',
      visibility: 'public',
      sharedWith: [],
      tags: ['pre-errata', 'variant', 'official-text'],
      categories: ['power'],
      entryCount: 0,
      subscriberCount: 0,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    console.log('Pack created:', packRef.id);
  }

  // Upsert entries by name
  const entriesCol = packRef.collection('entries');
  const current = await entriesCol.get();
  const have = new Set(current.docs.map(d => d.data().name));
  let added = 0;
  for (const entry of ENTRIES) {
    if (have.has(entry.name)) {
      console.log('Skip (exists):', entry.name);
      continue;
    }
    await entriesCol.add({
      ...entry,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    console.log('Added:', entry.name);
    added++;
  }
  if (added > 0 || existing.empty) {
    await packRef.update({
      entryCount: current.size + added,
      updatedAt: FieldValue.serverTimestamp(),
    });
  }
  console.log('Done. Pack id:', packRef.id, '| entries:', current.size + added);
}

main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
