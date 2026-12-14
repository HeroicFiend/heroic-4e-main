-- 070: Pacifist Healer per RAW (tracker V7nSIHZq).
--
-- Book text (Divine Power p.137, verified against the PDF):
--   "Benefit: When you use a divine power that allows a target to spend a
--    healing surge, the target regains additional hit points equal to 1d6 +
--    your Charisma modifier. The additional hit points increase to 2d6 +
--    your Charisma modifier at 11th level, and to 3d6 + your Charisma
--    modifier at 21st level.
--    Also, whenever you deal damage to a bloodied enemy, you are stunned
--    until the end of your next turn."
--
-- The feat had ZERO rule nodes — invisible everywhere. Three nodes:
--   * divine-scoped healing statadd, "+Charisma modifier", surge-only
--     condition → FOLDS into the computed healed number on any DIVINE
--     power whose text confirms a healing surge spend (Healing Word,
--     Healing Strike, Cure X Wounds…), exactly the 042 Healer's Lore
--     idiom. Inspiring Word (martial) correctly excluded by the keyword.
--   * divine-scoped healing textstring for the DICE half (1d6/2d6/3d6 is
--     tier-dynamic — reminder line, Gloves-of-the-Healer precedent).
--   * ':damage' drawback reminder on damage cards — the stun rider is
--     build-defining for a pacifist build and RAW applies it to ANY
--     damage dealt to a bloodied enemy.
--
-- Neighbor audit while in here (shipped 042 rows left untouched; both are
-- low-impact and need their own guarded pass):
--   * Healer's Lore is bucketed 'ID_FMP_CLASS_2:healing' — RAW scopes it
--     to cleric powers WITH THE HEALING KEYWORD; a keyword gate
--     ('ID_FMP_CLASS_2,healing:healing') would be exact. Surge-spending
--     cleric powers without the Healing keyword are vanishingly rare.
--   * Healer's Implement is bucketed cleric ('ID_FMP_CLASS_2') but RAW
--     says "one of your DIVINE healing powers" — multiclass divine users
--     are under-served by the narrower scope.
--
-- Idempotent via the empty-rules guard.

BEGIN;

UPDATE raw_elements SET rules = '[
  {"tag":"statadd","attrs":{"name":"divine:healing","value":"+Charisma modifier","condition":"when the target spends a healing surge (Pacifist Healer)"}},
  {"tag":"textstring","attrs":{"name":"divine:healing","value":"Pacifist Healer: the target regains +1d6 additional hit points when spending a healing surge (2d6 at 11th level, 3d6 at 21st; the Charisma modifier is folded into the number above)"}},
  {"tag":"textstring","attrs":{"name":":damage","value":"Pacifist Healer drawback: whenever you deal damage to a bloodied enemy, you are stunned until the end of your next turn"}}
]'::jsonb
WHERE internal_id = 'ID_FMP_FEAT_1547' AND (rules = '[]'::jsonb OR rules IS NULL);

COMMIT;
