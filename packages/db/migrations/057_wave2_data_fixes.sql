-- 057: Wave-2 engine-audit data fixes (P10 / P11 / P15 from
-- plans/vtt-research/wave2-data-findings.md).
--
-- The interpreter serves the parsed `rules` JSONB on raw_elements — every
-- rules change here updates BOTH `rules` (what executes) and `raw_xml`
-- (provenance, and what re-audits read). All statements are guarded and
-- idempotent.

-- ────────────────────────────────────────────────────────────────────
-- P10: Hobgoblin Weapon Training (Dragon 419) — the benefit text says
-- "You gain proficiency with all flails and spears" and the damage half
-- is correctly group-scoped, but proficiency was granted as 8 hand-listed
-- weapons. Expand to full group membership (comma-split groups included:
-- Gouge is "Axe, Spear"; Greatspear/Longspear/Zadatl are "Polearm, Spear").
-- All 15 INTERNAL proficiency ids verified to exist in raw_elements.
-- Deliberately excluded: Gloom Pact Weapon (pact implement-weapon granted
-- by its own warlock feature, not a mundane flail you train with).

UPDATE raw_elements
SET rules = coalesce(rules, '[]'::jsonb) || '[
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(ALHULAK)","type":"Proficiency"}},
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(BOLA)","type":"Proficiency"}},
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(CAHULAKS)","type":"Proficiency"}},
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(KUSARI-GAMA)","type":"Proficiency"}},
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(NET)","type":"Proficiency"}},
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(SCOURGE)","type":"Proficiency"}},
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(SPIKED_CHAIN)","type":"Proficiency"}},
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(GYTHKA)","type":"Proficiency"}},
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(JAVELIN)","type":"Proficiency"}},
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(LANCE)","type":"Proficiency"}},
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(PIKE)","type":"Proficiency"}},
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(TRATNYR)","type":"Proficiency"}},
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(TRIDENT)","type":"Proficiency"}},
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(GOUGE)","type":"Proficiency"}},
  {"tag":"grant","attrs":{"name":"ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(ZADATL)","type":"Proficiency"}}
]'::jsonb
WHERE internal_id = 'ID_TIV_FEAT_DRAGON_MAGAZINE_419-4'
  AND rules::text NOT LIKE '%(GOUGE)%';

UPDATE raw_elements
SET raw_xml = regexp_replace(raw_xml,
  '(<grant name="ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_\(DOUBLE_FLAIL\)"\s+type="Proficiency" /></grant>)',
  '\1' ||
  E'\r      <grant name="ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(ALHULAK)" type="Proficiency" /></grant>' ||
  E'\r      <grant name="ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(BOLA)" type="Proficiency" /></grant>' ||
  E'\r      <grant name="ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(CAHULAKS)" type="Proficiency" /></grant>' ||
  E'\r      <grant name="ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(KUSARI-GAMA)" type="Proficiency" /></grant>' ||
  E'\r      <grant name="ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(NET)" type="Proficiency" /></grant>' ||
  E'\r      <grant name="ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(SCOURGE)" type="Proficiency" /></grant>' ||
  E'\r      <grant name="ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(SPIKED_CHAIN)" type="Proficiency" /></grant>' ||
  E'\r      <grant name="ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(GYTHKA)" type="Proficiency" /></grant>' ||
  E'\r      <grant name="ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(JAVELIN)" type="Proficiency" /></grant>' ||
  E'\r      <grant name="ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(LANCE)" type="Proficiency" /></grant>' ||
  E'\r      <grant name="ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(PIKE)" type="Proficiency" /></grant>' ||
  E'\r      <grant name="ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(TRATNYR)" type="Proficiency" /></grant>' ||
  E'\r      <grant name="ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(TRIDENT)" type="Proficiency" /></grant>' ||
  E'\r      <grant name="ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(GOUGE)" type="Proficiency" /></grant>' ||
  E'\r      <grant name="ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(ZADATL)" type="Proficiency" /></grant>')
WHERE internal_id = 'ID_TIV_FEAT_DRAGON_MAGAZINE_419-4'
  AND raw_xml NOT LIKE '%(GOUGE)%';

-- Stray group value: "Spear - Secondary End" is the only row with
-- Group = "Spears" (plural) — invisible to every group matcher.
UPDATE entries
SET fields = jsonb_set(fields, '{Group}', to_jsonb('Spear'::text))
WHERE internal_id = 'ID_INTERNAL_SPEAR_SECONDARY_END'
  AND fields->>'Group' = 'Spears';

UPDATE entries e SET search_text = trim(regexp_replace(
  coalesce(e.name, '') || ' ' ||
  coalesce(e.source_book, '') || ' ' ||
  coalesce((SELECT string_agg(t.k || ' ' || t.v, ' ')
            FROM jsonb_each_text(coalesce(e.fields, '{}'::jsonb)) AS t(k, v)
            WHERE t.k NOT LIKE '\_%'), '') || ' ' ||
  regexp_replace(coalesce(e.description, ''), '<[^>]*>', ' ', 'g'),
  '\s+', ' ', 'g'))
WHERE e.internal_id = 'ID_INTERNAL_SPEAR_SECONDARY_END';

-- ────────────────────────────────────────────────────────────────────
-- P11: Ninefold Master L16 "Draconic Resistance" — the select works but
-- all five choosable children (acid/cold/fire/lightning/poison) are
-- text-only: picking one granted zero resistance on the sheet. Inject the
-- exact accumulator pattern prod already uses for "5 + one-half your
-- level" (ID_FMP_RACIAL_TRAIT_1065 Acid Resistance), with a private
-- per-element accumulator name so it never collides with the racial
-- "_generic <type> resist" channels.

UPDATE raw_elements
SET rules = ('[
  {"tag":"statadd","attrs":{"name":"_draconic ' || lower(x.dmg) || ' resist","value":"+5"}},
  {"tag":"statadd","attrs":{"name":"_draconic ' || lower(x.dmg) || ' resist","value":"+HALF-LEVEL"}},
  {"tag":"statadd","attrs":{"name":"resist:' || lower(x.dmg) || '","type":"resist","value":"_draconic ' || lower(x.dmg) || ' resist"}}
]')::jsonb,
    raw_xml = replace(raw_xml,
      '<specific name="_SupportsID"> ID_FMP_CLASS_FEATURE_2125 </specific>',
      '<specific name="_SupportsID"> ID_FMP_CLASS_FEATURE_2125 </specific>'
      || E'\r      <rules>'
      || E'\r         <statadd name="_draconic ' || lower(x.dmg) || ' resist" value="+5" /></statadd>'
      || E'\r         <statadd name="_draconic ' || lower(x.dmg) || ' resist" value="+HALF-LEVEL" /></statadd>'
      || E'\r         <statadd name="resist:' || lower(x.dmg) || '" value="_draconic ' || lower(x.dmg) || ' resist" type="resist" /></statadd>'
      || E'\r      </rules>')
FROM (VALUES ('ACID'), ('COLD'), ('FIRE'), ('LIGHTNING'), ('POISON')) AS x(dmg)
WHERE raw_elements.internal_id = 'ID_INTERNAL_CLASS_FEATURE_DRACONIC_RESISTANCE_' || x.dmg
  AND coalesce(raw_elements.rules, '[]'::jsonb) = '[]'::jsonb;

-- ────────────────────────────────────────────────────────────────────
-- P15: ID_COMMUNITY_FEAT_IMPROVED_STEED_SILVER_DRAGON is a ghost entries
-- row duplicating ID_FMP_FEAT_3544 (no raw_elements backing, no tier
-- token). Mark it with CB's picker-suppression marker instead of deleting
-- — saved characters may reference the id. The print_prereqs display
-- fallback explicitly excludes 'Unselectable' rows, so nothing renders it.

UPDATE entries
SET prereqs = 'Unselectable'
WHERE internal_id = 'ID_COMMUNITY_FEAT_IMPROVED_STEED_SILVER_DRAGON'
  AND (prereqs IS NULL OR prereqs NOT LIKE '%Unselectable%');
