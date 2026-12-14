/**
 * Data-invariant sweep — asserts properties of PROD data that code silently
 * depends on. Data shape is a bug surface equal to code (migrations 022-025
 * touched ~800 entries): run nightly (CI cron) and after data migrations.
 *
 *   node scripts/data-invariants.mjs
 *
 * The site read: API_URL when set, else SITE_ORIGIN from the site settings (scripts/lib/site-settings.mjs). With
 * neither it stops (exit 2) and says how to set it.
 */
import { requireSiteOrigin } from './lib/site-settings.mjs';

const BASE = process.env.API_URL ?? requireSiteOrigin('data-invariants (it checks the deployed site\'s data)');
const fails = [];
const ok = (m) => console.log(`  ✓ ${m}`);
const bad = (m, d) => { fails.push(m); console.error(`  ✖ ${m}${d ? ` — ${d}` : ''}`); };
const j = async (path, init) => {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${BASE}${path}`, init);
    if (res.ok) return res.json();
    if (res.status >= 500 && attempt < 2) { await new Promise(r => setTimeout(r, 1500)); continue; }
    throw new Error(`${res.status} ${path}`);
  }
};

// ── 1. Category counts stay above floors (mass-deletion tripwire) ──
// Direct per-category totals: /api/categories only lists BROWSABLE
// categories (superior-implement, language, implement are filtered out).
const FLOORS = { power: 9000, feat: 3000, item: 8000, monster: 4000, ritual: 300, 'superior-implement': 35, class: 40, race: 40, trap: 500, language: 20 };
for (const [slug, floor] of Object.entries(FLOORS)) {
  const total = (await j(`/api/entries?category=${slug}&limit=1`)).total ?? 0;
  if (total >= floor) ok(`${slug}: ${total} ≥ ${floor}`);
  else bad(`${slug} count above floor`, `${total} < ${floor}`);
}

// ── 2. Every superior implement's Properties parse to known tokens ──
{
  // Math-bearing tokens (accurate/deadly/energized/unerring/undeniable/
  // unstoppable) plus display-only ones — ki foci carry mobile/blinking/
  // reaching (first sweep run's real find, 2026-07-30).
  const KNOWN = new Set(['accurate', 'deadly', 'distant', 'forceful', 'empowered crit', 'energized', 'shielding', 'unerring', 'undeniable', 'unstoppable', 'light thrown', 'off-hand', 'mobile', 'blinking', 'reaching']);
  const items = (await j('/api/entries?category=superior-implement&limit=100')).items;
  let unknown = 0;
  for (const it of items) {
    const d = (await j(`/api/entries/${it.id}`)).entry;
    const props = (d.fields?.['Properties'] ?? '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    for (const p of props) {
      const base = p.replace(/\s*\([a-z ]+\)$/, '');
      if (!KNOWN.has(base)) { unknown++; console.error(`    unknown property "${p}" on ${it.name}`); }
    }
  }
  if (unknown === 0) ok(`superior implement properties all parse (${items.length} items)`);
  else bad('superior implement properties parse', `${unknown} unknown tokens`);
}

// ── 3. Every ritual-casting class's Free Rituals text parses ──
{
  const { parseFreeRitualBuckets } = await import('../packages/client/src/utils/ritualBudget.js');
  const classes = (await j('/api/entries?category=class&limit=100')).items;
  let checked = 0, broken = 0;
  for (const c of classes) {
    if (!c.internalId?.startsWith('ID_')) continue;
    const bundle = await j(`/api/interpreter/entry-bundle/${encodeURIComponent(c.internalId)}`);
    for (const e of bundle.entries ?? []) {
      for (const node of e.rules ?? []) {
        if (node.tag === 'textstring' && node.attrs?.name === 'Free Rituals') {
          checked++;
          const text = String(node.attrs.value ?? '');
          const buckets = parseFreeRitualBuckets(text.replace(/^\*\s*/, ''), 30);
          // "you have been given" classes legitimately parse to zero picks.
          if (buckets.length === 0 && /entitled|free 1st/i.test(text)) {
            broken++;
            console.error(`    Free Rituals text failed to parse for ${c.name}: ${text.slice(0, 100)}`);
          }
        }
      }
    }
  }
  if (broken === 0) ok(`Free Rituals texts parse (${checked} classes carry one)`);
  else bad('Free Rituals texts parse', `${broken} unparsed`);
}

// ── 4. Multi-attack powers: Primary Attack implies Primary Target ──
{
  const r = await j('/api/entries', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ category: 'power', random: true, limit: 50 }),
  });
  let holes = 0;
  for (const p of r.items) {
    const d = (await j(`/api/entries/${p.id}`)).entry;
    const f = d.fields ?? {};
    if (f['Primary Attack'] && !f['Primary Target'] && !f['Target'] && !f['Targets']) {
      holes++;
      console.error(`    ${p.name}: Primary Attack without any target field`);
    }
  }
  if (holes === 0) ok('sampled powers: Primary Attack ⇒ some target field (50 sampled)');
  else bad('powers target-field integrity', `${holes} holes in sample`);
}

// ── 5. Feat tiers are a known set (case-insensitively) ──
// The builder's tier filter and eligibility floor both key on these values.
// 38 feats shipped with capitalized tiers and were invisible to every
// character until the filter went case-insensitive (v0.6.144, a user's
// Sorcerous Power). Unknown values FAIL; case variants WARN until the
// normalization migration (027) is approved and applied.
{
  const KNOWN = new Set(['heroic', 'paragon', 'epic']);
  const tiers = (await j('/api/filters/feat')).tiers ?? [];
  const unknown = tiers.filter(t => !KNOWN.has(String(t).toLowerCase()));
  const caseVariants = tiers.filter(t => KNOWN.has(String(t).toLowerCase()) && t !== String(t).toLowerCase());
  if (unknown.length === 0) ok(`feat tiers all recognized (${tiers.join(', ')})`);
  else bad('feat tiers recognized', `unknown values: ${unknown.join(', ')}`);
  if (caseVariants.length > 0) console.warn(`    ⚠ case-variant tiers present (migration 027 pending): ${caseVariants.join(', ')}`);
}

// ── 6. Feats carry display text ──
// The sheet's feat cards and the picker's tooltips read description (only
// 2 of 3,712 feats have a Benefit field — v0.6.147's blank-card bug). If a
// data import ever strips descriptions, this trips before users see boxes.
{
  const r = await j('/api/entries', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ category: 'feat', random: true, limit: 40 }),
  });
  let blank = 0;
  for (const f of r.items) {
    const d = (await j(`/api/entries/${f.id}`)).entry;
    const hasText = (d.description && d.description.trim().length > 10)
      || d.fields?.Benefit || d.fields?.['Short Description'];
    if (!hasText) { blank++; console.error(`    feat with no display text: ${f.name}`); }
  }
  if (blank === 0) ok('sampled feats all carry display text (40 sampled)');
  else bad('feats carry display text', `${blank} blank in sample`);
}

// ── Search-index canaries: fields text MUST be findable via search ──
// search_text is written only at import; data migrations that edit
// fields/description drift it, and drifted-to-empty rows vanish from
// search entirely (Servitude in Death, 2026-08-17 → migration
// 052 full rebuild). Each canary is a distinctive FIELDS-only phrase:
// if any stops matching, the index has drifted from the data again.
{
  const CANARIES = [
    { q: '"rises at the start of its next turn as an undead creature"', expect: 'Servitude in Death' },
    { q: '"1 hit point" cleric necrotic', expect: 'Servitude in Death' },
    { q: '"you make two attack rolls and use either result"', expect: 'Oath of Enmity' },
    // Field KEYS are indexed (053): "Sustain Minor" is a label, not body text.
    { q: '"sustain minor"', expect: 'Alluring Lights' },
    // Wave-1 sweep fixes (055): renamed power + corrected feat text stay findable.
    { q: 'daring shout', expect: 'Daring Shout' },
    { q: '"gythka claw swoop"', expect: 'Gythka Novice' },
    // 056 authored set: the famous missing entries stay present.
    { q: 'tiamat', expect: 'Tiamat' },
    { q: 'blast scepter', expect: 'Blast Scepter +2' },
    { q: '"bloodthirsty wrath"', expect: "Gruumsh's Bloodthirsty Wrath (level 3)" },
    // 059/060 rules-clarification glossary sets stay present + searchable.
    { q: 'mark stacking', expect: 'Mark Stacking' },
    { q: 'teleport speed', expect: 'Teleport Speed' },
    { q: 'masterwork armor', expect: 'Masterwork Armor' },
  ];
  for (const c of CANARIES) {
    const r = await j(`/api/search?q=${encodeURIComponent(c.q)}&limit=60`);
    const hit = (r.items ?? []).some(it => it.entry?.name === c.expect);
    if (hit) ok(`search canary: ${c.expect} findable via its fields text`);
    else bad(`search canary: ${c.expect}`, `query ${c.q} did not return it`);
  }
}

// ── Rules-payload canaries (057): parsed rules JSONB must keep the
// wave-2 injections — a re-import from CB XML without the migration
// would silently revert them (text-only features grant nothing).
{
  const r = await j('/api/interpreter/entry-bundles', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids: [
      'ID_INTERNAL_CLASS_FEATURE_DRACONIC_RESISTANCE_FIRE',
      'ID_TIV_FEAT_DRAGON_MAGAZINE_419-4',
    ] }),
  });
  const byId = Object.fromEntries((r.entries ?? []).map(e => [e.internalId, e]));
  const drac = byId['ID_INTERNAL_CLASS_FEATURE_DRACONIC_RESISTANCE_FIRE'];
  if (drac?.rules?.some(n => n.tag === 'statadd' && n.attrs?.name === 'resist:fire')) {
    ok('Draconic Resistance Fire carries its resist:fire statadd (057)');
  } else bad('Draconic Resistance Fire rules payload', 'resist:fire statadd missing');
  const hob = byId['ID_TIV_FEAT_DRAGON_MAGAZINE_419-4'];
  if (hob?.rules?.some(n => n.tag === 'grant' && /\(GOUGE\)/.test(n.attrs?.name ?? ''))) {
    ok('Hobgoblin Weapon Training grants Gouge proficiency (057)');
  } else bad('Hobgoblin Weapon Training group expansion', 'Gouge grant missing');
}

if (fails.length) {
  console.error(`\nDATA INVARIANTS FAILED: ${fails.join('; ')}`);
  process.exit(1);
}
console.log('\nDATA INVARIANTS GREEN');
