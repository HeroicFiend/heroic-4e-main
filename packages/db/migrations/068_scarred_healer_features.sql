-- 068: Scarred Healer paragon path features carried NO rules — the +Con /
-- +Wis healing riders never reached power cards or the healing math
-- (tracker j26nsOiClMKZOrKZRwov, Hybrid Ranger|Shaman).
-- Values verbatim from Primal Power p.108; same authoring shape as the
-- healing census (038) and Healer's Lore (042): ability-modifier values
-- resolve live, `condition` renders as the card's reminder line, and the
-- Healing Paths phrasing matches the surge-only fold (its target is
-- always within 5 of the spirit for the caster's own heals, so folding
-- into surge-spending heal numbers is RAW-faithful).
-- Idempotent via per-feature guards.

BEGIN;

-- Scar's Gift (11): "When you use a primal healing power on a target
-- adjacent to your spirit companion, the target regains additional hit
-- points equal to your Constitution modifier."
UPDATE raw_elements SET rules = rules || '[
  {"tag":"statadd","attrs":{"name":"primal,healing:healing","value":"+Constitution modifier","condition":"while the target is adjacent to your spirit companion (Scar''s Gift)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_CLASS_FEATURE_2017'
  AND NOT (rules::text LIKE '%Scar''s Gift%');

-- Healing Paths (16): "When any ally within 5 squares of you or your
-- spirit companion spends a healing surge to regain hit points, he or she
-- regains additional hit points equal to your Wisdom modifier."
UPDATE raw_elements SET rules = rules || '[
  {"tag":"statadd","attrs":{"name":"Healing","value":"+Wisdom modifier","condition":"when an ally within 5 squares of you or your spirit companion spends a healing surge (Healing Paths)"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_CLASS_FEATURE_2019'
  AND NOT (rules::text LIKE '%Healing Paths%');

COMMIT;
