-- 022: CB community bug-fix corrections (from CBLoader 01-bug-fixes.part audit, 2026-07-29)
-- Idempotent: every update is guarded on the current (wrong) value or absence.

-- Skill power prerequisites (vanilla CB gated these by class list instead
-- of the PH3 trained-in-skill rule; our import ended up with EMPTY prereqs)
UPDATE entries SET prereqs = 'You must be trained in Acrobatics.' WHERE id = 'b3479afb-8843-4dbd-bfff-f0d94a4b58aa' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Acrobatics.' WHERE id = '177a0dd7-3378-435b-b4e6-fd4e5ee89852' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Acrobatics.' WHERE id = 'bed42183-87de-445d-b179-6b7fc3a7af5c' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Arcana.' WHERE id = '5d664a84-1fc2-47f3-99e4-a065a141f06e' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Arcana.' WHERE id = 'caf994d2-9036-4b60-be86-c9aef67a4b4b' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Arcana.' WHERE id = '42e19803-f75c-40fa-960e-b26e3b6b2efa' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Athletics.' WHERE id = '50470c94-003f-47b8-b189-d7a35236beec' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Athletics.' WHERE id = '68edd5d5-cb67-4392-a688-3c1916963628' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Athletics.' WHERE id = '10b058a4-be40-4700-b0e2-03bf71c8aec0' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Bluff.' WHERE id = '312b4806-e564-4ab6-821f-fc1f2c377f02' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Bluff.' WHERE id = '70e1650c-bea1-4f4b-848d-7c72fb233dd5' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Bluff.' WHERE id = '263bd2f9-11e0-405f-988e-1fc29afe9153' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Diplomacy.' WHERE id = '0d92baf8-1d85-424e-a30c-595869ec2f00' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Diplomacy.' WHERE id = 'b1d8876b-b15b-47e6-bba3-a5f394e6731e' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Diplomacy.' WHERE id = '6dec21e0-6cbd-41bf-8e09-e9be28b31f45' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Dungeoneering.' WHERE id = '0cfec5df-67a7-4d75-b5c1-60892726a32e' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Dungeoneering.' WHERE id = 'b4a8fff9-8113-43da-81b8-31dc533475ed' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Dungeoneering.' WHERE id = 'f41271f7-8025-47df-8e9a-87ba224c5329' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Endurance.' WHERE id = '1c745eb1-7398-423a-80fd-aad1ce912a95' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Endurance.' WHERE id = '002e13f2-6bce-4271-87d0-8cf6f92551dd' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Endurance.' WHERE id = '30af767e-3bf7-49af-82b9-00f0c0d6c87c' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Heal.' WHERE id = 'b172fd6d-afec-42b0-965a-1ce11289d587' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Heal.' WHERE id = '2f487aed-4ab4-4e1d-ad2f-12fe36814129' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Heal.' WHERE id = '303ffa8b-6c43-4cb6-8fe0-79f4825b9dc7' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in History.' WHERE id = '248b5344-a605-41d3-9e25-467161f70032' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in History.' WHERE id = 'b59c71d9-9f0f-4d29-8f6a-2a898485e7cb' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Insight.' WHERE id = '4cab5aa0-ca07-4e0a-8251-c7f82c0a672e' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Insight.' WHERE id = '9f5d4462-9dee-49c2-9c56-361c66e3014c' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Insight.' WHERE id = 'b063775f-2713-4b4b-845b-19d941d07898' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Intimidate.' WHERE id = 'cc263717-376a-41d7-aaed-312daa9334db' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Intimidate.' WHERE id = '6c4c0c38-bcad-4094-aabc-50c40551d078' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Intimidate.' WHERE id = '9607a965-c4b2-4d52-9833-01fbf1458bc4' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Nature.' WHERE id = '60d48980-a1bd-4495-bb87-03dbd54d42e5' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Nature.' WHERE id = '65842e7a-9dd2-4126-b2b0-4f5e2f70238b' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Nature.' WHERE id = 'b6058eba-9944-4d50-b12d-4447fcda4cfa' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Perception.' WHERE id = 'd6af5ed2-799b-4022-97c1-05ea4ea70fdd' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Perception.' WHERE id = '6ab6c876-42c8-4bc6-95a7-e9c527943545' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Perception.' WHERE id = 'd48a2f2e-c394-451c-b1c8-79e6bf106f76' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Religion.' WHERE id = '0ebc6a99-19fe-45d8-b8fb-c3d1b16ab494' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Religion.' WHERE id = '1efa914b-066e-4d23-9646-83d872c4dfad' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Religion.' WHERE id = '2834ab35-bdb9-4d54-94e4-072cf7397513' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Stealth.' WHERE id = 'f10ffc36-83fa-4a63-b8fd-735b545e16af' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Stealth.' WHERE id = 'e51fa9d0-09e4-4261-b507-1610cb7c4dea' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Stealth.' WHERE id = '18c05537-1d1f-4a25-9fbd-bd2c28c7dc5d' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Streetwise.' WHERE id = 'ef04fbab-d2a4-46f5-adc3-020752c440a3' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Streetwise.' WHERE id = '471418ae-cfc5-469d-b95b-cabe2696bd08' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Streetwise.' WHERE id = 'e3cf89d6-50ce-4c9d-8446-128373a27793' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Thievery.' WHERE id = 'd6120082-cbd2-4144-bd30-e5082765111a' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Thievery.' WHERE id = '4e20bf65-acd4-4951-8c51-51256d984ca7' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Thievery.' WHERE id = '541d5a45-1622-426d-af36-868f60ea2653' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Acrobatics.' WHERE id = '8fb13e18-e2fd-4acd-9b6c-91dc9b0f705a' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Acrobatics.' WHERE id = 'ab155365-58fa-44ad-b1cc-3f86580e5cf9' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Acrobatics.' WHERE id = '4616f098-c632-41b8-a3fe-535dc52319d2' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Acrobatics.' WHERE id = '1a32fc20-48da-49f4-aa9f-d5b0d35f325c' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Acrobatics.' WHERE id = 'a55fc30f-c06e-4ce6-8dd3-2dc80f1c069d' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Arcana.' WHERE id = '3c5a99cb-aa2c-4bbc-9a0d-0a496a371ade' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Arcana.' WHERE id = 'b6d37d71-950a-404c-aeeb-1ec089342a24' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Athletics.' WHERE id = 'bd5144e2-2dea-4703-b414-dd98bd674ad8' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Athletics.' WHERE id = 'ee0166a6-024a-4bf8-93cb-992eeb66e808' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Bluff.' WHERE id = '0d614b80-c29a-49aa-a9f9-f9fd8ff7ead5' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Bluff.' WHERE id = 'dc2ffdfa-7292-4299-8ec6-27ca3db5fe5e' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Bluff.' WHERE id = '5df4b6cc-d4ac-4b97-bea1-fa7c0869069a' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Bluff.' WHERE id = 'e2189f55-30f6-4c16-8a14-7b14949ca801' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Diplomacy.' WHERE id = '11f59932-cdfc-4cb6-a502-c1adcda31aa1' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Diplomacy.' WHERE id = '564a434b-bf24-4511-bf40-39cb968be992' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Diplomacy.' WHERE id = '8d5467a8-042b-45be-b6c9-e2a6c7b995e8' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Diplomacy.' WHERE id = 'e5dae21f-db09-494f-9c1d-a7ed43f9b1d6' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Dungeoneering.' WHERE id = '46204907-6ef6-4a24-8f1f-f7ce279b14ac' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Dungeoneering.' WHERE id = 'ba0511a9-b79d-4690-ae7c-7594cf69560f' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Endurance.' WHERE id = '51de3d97-f2d6-4d03-95ec-3acc2e1e5ae6' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Endurance.' WHERE id = 'd6af382f-8f99-4c69-8bcf-e30bdd3d6ecb' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Endurance.' WHERE id = '0ce5a1d9-f2d1-4aeb-89a1-3cf48ae65d7e' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Heal.' WHERE id = '38ebacbf-044b-473a-84b3-c3cb833f7170' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Heal.' WHERE id = 'ab4cc7f8-2712-45ee-ac58-89afebf1b405' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Heal.' WHERE id = '26223cff-75c3-40ba-8e4c-e8e1403e3c30' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in History.' WHERE id = 'f13abaf3-3df2-4302-9763-2ec7c341d07d' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Insight.' WHERE id = 'cdcb32cf-5ad0-42a4-8420-780b42d916e5' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Insight.' WHERE id = 'a34996fc-c934-41e4-bdd4-db53991ddcf4' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Religion.' WHERE id = '75a6f6d8-ccc5-4993-b45e-8be033915a7f' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Arcana.' WHERE id = '43145201-63f0-42fa-97d1-0a3be8d8939a' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Endurance.' WHERE id = '99634d71-2c44-4208-b7e2-5c8f1e5fced9' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in History.' WHERE id = 'adacf614-eddf-48da-9db4-033b3eb7ffd3' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Nature.' WHERE id = '46ebec39-98f8-4f76-9bdd-5de18d55f769' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Religion.' WHERE id = 'd1a5e69e-b5b4-431c-9b33-7c1b5c0feed5' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Arcana.' WHERE id = 'abaa1271-c653-4c0c-827a-4328e3ce17a6' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Dungeoneering.' WHERE id = '61bc35a5-6b40-4636-bd6c-207c2ae4f8a7' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in History.' WHERE id = '775b023b-70fc-4f3a-bdce-dd35af3aaee6' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Nature.' WHERE id = '627e61de-0ee9-42df-8401-0bbc000f8c32' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Religion.' WHERE id = 'df9d44ed-90d7-497b-a5ec-8feaa334d3a8' AND (prereqs IS NULL OR prereqs = '');
UPDATE entries SET prereqs = 'You must be trained in Athletics, you must worship Kord or must worship Tempus.' WHERE id = '3ae65f20-c480-48ce-871f-32c11883a8f7' AND (prereqs IS NULL OR prereqs = '');

-- Deity skill powers (Dragon): worship clause missing from prereqs
UPDATE entries SET prereqs = 'You must be trained in Athletics, you must worship Kord or must worship Tempus.' WHERE id = '3ae65f20-c480-48ce-871f-32c11883a8f7' AND prereqs NOT ILIKE '%worship%';
UPDATE entries SET prereqs = 'You must be trained in Athletics, you must worship Kord or must worship Tempus.' WHERE id = '2698fa77-17be-44b7-ac28-da27e75e8f18' AND prereqs NOT ILIKE '%worship%';
UPDATE entries SET prereqs = 'You must be trained in Endurance, you must worship Kord or must worship Tempus.' WHERE id = '35525b23-294d-4c45-a0ed-6bd676595672' AND prereqs NOT ILIKE '%worship%';
UPDATE entries SET prereqs = 'You must be trained in Endurance, you must worship Kord or must worship Tempus.' WHERE id = 'e76c3472-6985-4085-81ed-eb6f5b3ea4e3' AND prereqs NOT ILIKE '%worship%';
UPDATE entries SET prereqs = 'You must be trained in Endurance, you must worship Kord or must worship Tempus.' WHERE id = '29161198-a3fb-4c70-b6a7-5abf288248d8' AND prereqs NOT ILIKE '%worship%';

-- Duelist's Prowess Attack: both Requirement lines (dupe specifics collapsed on import)
UPDATE entries SET fields = jsonb_set(fields, '{Requirement}', to_jsonb('The power Duelist''s Prowess must be active in order to use this power.'::text)) WHERE id = 'fbab59fd-e829-4751-94bc-507cc2a1af60';
UPDATE entries SET fields = jsonb_set(fields, '{" Requirement"}', to_jsonb('You must be wielding a light blade.'::text)) WHERE id = 'fbab59fd-e829-4751-94bc-507cc2a1af60';
-- Lashing Blade Attack: both Requirement lines
UPDATE entries SET fields = jsonb_set(fields, '{Requirement}', to_jsonb('You must be wielding a light blade.'::text)) WHERE id = '37daddb6-9202-4865-ad15-4375347497f6';
UPDATE entries SET fields = jsonb_set(fields, '{" Requirement"}', to_jsonb('The power Lashing Blade must be active in order to use this power.'::text)) WHERE id = '37daddb6-9202-4865-ad15-4375347497f6';
-- Form of the Imperious Phoenix Attack: both Effect lines
UPDATE entries SET fields = jsonb_set(fields, '{Effect}', to_jsonb('Before the attack, you teleport your speed.'::text)) WHERE id = '5c85a883-7f42-43e1-809b-43d8feebb0e9';
UPDATE entries SET fields = jsonb_set(fields, '{" Effect"}', to_jsonb('Your current hit point value changes to your bloodied value, and you remove from yourself every effect that a save can end.'::text)) WHERE id = '5c85a883-7f42-43e1-809b-43d8feebb0e9';
-- Lightning Rush: base + synthesized augment sub-entries get the real Effect;
-- the bogus augment-2 Effect override is removed (augment changes Hit only)
UPDATE entries SET fields = jsonb_set(fields, '{Effect}', to_jsonb('Before the attack, you move your speed to a square adjacent to the triggering enemy.'::text)) WHERE category = 'power' AND name = 'Lightning Rush' AND fields->>'Effect' LIKE '%standard action%';
UPDATE entries SET fields = fields - ' Effect' WHERE category = 'power' AND name = 'Lightning Rush' AND fields->>' Effect' LIKE '%standard action%';
UPDATE entries SET fields = jsonb_set(fields, '{Effect}', to_jsonb('Before the attack, you move your speed to a square adjacent to the triggering enemy.'::text)) WHERE category = 'power' AND name = 'Lightning Rush (Augment 0)' AND fields->>'Effect' LIKE '%standard action%';
UPDATE entries SET fields = jsonb_set(fields, '{Effect}', to_jsonb('Before the attack, you move your speed to a square adjacent to the triggering enemy.'::text)) WHERE category = 'power' AND name = 'Lightning Rush (Augment 1)' AND fields->>'Effect' LIKE '%standard action%';
UPDATE entries SET fields = jsonb_set(fields, '{Effect}', to_jsonb('Before the attack, you move your speed to a square adjacent to the triggering enemy.'::text)) WHERE category = 'power' AND name = 'Lightning Rush (Augment 2)' AND fields->>'Effect' LIKE '%standard action%';

-- Instant Escape: trigger typo
UPDATE entries SET fields = jsonb_set(fields, '{Trigger}', to_jsonb('An effect immobilizes, restrains, or slows you'::text)) WHERE id = '2fb4f648-a64a-4cb8-b89c-6bd711d17d53' AND fields->>'Trigger' LIKE '%restraines%';
