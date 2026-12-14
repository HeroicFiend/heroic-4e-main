<script setup lang="ts">
/**
 * User Guide — the manual the tours and shortcut modals aren't.
 *
 * Born from a user (Discord 2026-08-09): "Is there any source of user
 * instructions that goes into more detail than the simple keystroke
 * guide you get with the Help button?" There wasn't. Now there is.
 *
 * Keep this honest: describe what's SHIPPED, in the order a table
 * encounters it. When a feature changes, update its section in the same
 * release.
 */
const sections = [
  { id: 'start', label: 'Getting started' },
  { id: 'builder', label: 'Character Builder' },
  { id: 'sheet', label: 'Character Sheet' },
  { id: 'compendium', label: 'Compendium' },
  { id: 'campaigns', label: 'Campaigns' },
  { id: 'encounters', label: 'Encounter Builder & Traps' },
  { id: 'maps', label: 'Map Editor' },
  { id: 'vtt', label: 'Playing on the VTT' },
  { id: 'messages', label: 'Messages' },
  { id: 'cards', label: 'Power Card Studio' },
  { id: 'import-export', label: 'Import & Export' },
  { id: 'homebrew', label: 'Homebrew' },
  { id: 'help', label: 'Getting help' },
];

function jump(id: string): void {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
</script>

<template>
  <div class="guide-page">
    <header class="guide-header">
      <h1>User Guide</h1>
      <p class="guide-sub">
        The full manual — more detail than the in-app tours and shortcut lists.
        New to the game itself? Start with the
        <router-link to="/new-to-4e">new-to-4e primer</router-link> instead.
      </p>
    </header>

    <nav class="guide-toc" aria-label="Guide sections">
      <button v-for="s in sections" :key="s.id" class="toc-link" @click="jump(s.id)">{{ s.label }}</button>
    </nav>

    <main class="guide-body">
      <section id="start">
        <h2>Getting started</h2>
        <p>You can browse the compendium, build characters, and design maps without an account. Signing in (top right) adds cloud saves: characters, maps, campaigns, decks, and prep documents follow you across devices. Most editors also keep a local autosave in your browser, so an accidental tab close rarely loses work — the builder and map editor both offer to restore unsaved changes when you return.</p>
        <p>The book icon in the header filters which source books appear everywhere on the site. If something you expect is missing from a picker, check there first — a hidden source hides its content site-wide.</p>
      </section>

      <section id="builder">
        <h2>Character Builder</h2>
        <p>The builder walks the 4e character sequence: race, class, abilities, skills, feats, powers, gear. Every list is prerequisite-checked against your current build — ineligible options say why. Two override switches in <b>Customize</b> (the gear icon) relax this when your table allows it: skill-training and feat-prerequisite overrides.</p>
        <p><b>Customize</b> also holds stat modifiers (a named bonus to any stat), <b>Bonus Entries</b> (grant any power, feat, or item outside the normal slots — these evaluate for real, they aren't just notes), ability overrides, starting-gold modes, and <b>Special Conditions</b> — story flags like Spellscarred that satisfy the matching prerequisites on feats and paragon paths.</p>
        <p>Multiclass power-swap feats (Novice/Acolyte/Adept Power) work inside the Powers step: the matching power group shows a note, and opening any slot there offers your multiclass class's powers alongside your own.</p>
        <p><b>Import</b> (next to Save; on phones it's in the top action bar) accepts a WotC Character Builder <code>.dnd4e</code> file or a Heroic4e JSON export. Imports map picks automatically and report anything they couldn't place.</p>
      </section>

      <section id="sheet">
        <h2>Character Sheet</h2>
        <p>The sheet computes everything from your build — attacks, defenses, skills, power cards. The <b><UiGlyph name="zap" /> My numbers</b> toggle switches power cards between book text and your character's actual math ("3[W] + Strength modifier" becomes real dice and totals, including phrases like "one-half your level"). Feat text that names one of your powers appears on that power's card; the feat-display mode (name only, full text, off) is in the sheet preferences.</p>
        <p><b>Play</b> starts a combat session: hit points, surges, temporary HP, conditions with their actual math applied to your rolls, save-ends tracking, and tap-to-roll on every attack line. On a phone, a bottom strip keeps HP and surge controls under your thumb, and the sheet becomes a one-column table companion. Custom card sections and the arrange mode let you reorder powers to match how you play.</p>
      </section>

      <section id="compendium">
        <h2>Compendium</h2>
        <p>Search covers powers, feats, items, monsters, classes, races, rituals, and the rules glossary. With a character active, the <b>character lens</b> annotates lists with eligibility, exactly as the builder would. Every entry has a stable link that unfurls with a proper card when pasted in Discord — same for character and homebrew links.</p>
      </section>

      <section id="campaigns">
        <h2>Campaigns</h2>
        <p>A campaign ties a table together: member characters, a party page, XP awards (with level-up readiness), a shared treasury and treasure-parcel planner that reads the party's item wishlists, session recaps, a campaign wiki, and session planning. Invite players with a join link. The community area adds recruitment listings and a looking-for-group board.</p>
      </section>

      <section id="encounters">
        <h2>Encounter Builder &amp; Traps</h2>
        <p>The encounter builder tracks the XP budget against party level and size, with filters by role, origin, and keyword, a random-encounter generator, and a loot roller. Saved encounters load straight into the VTT's encounter panel.</p>
        <p>The <b>Trap Designer</b> builds traps and hazards on 4e math: attack bonuses, damage by level tier (or <i>no damage — effect only</i>, for hazards that push, slide, or impose conditions without hurting), detect/disable DCs, countermeasures, and XP. Saved traps place onto VTT maps as hidden tokens the DM can reveal. Masterplan library imports bring traps and skill challenges in with their printed numbers kept verbatim.</p>
      </section>

      <section id="maps">
        <h2>Map Editor</h2>
        <p>Paint terrain, draw walls and doors (they block line of sight in play), place objects, lights, zones, labels, and multi-floor structures. The <b>layer tree</b> on the right manages everything: visibility, locking, custom groups, and renaming (F2 or double-click — names persist with the map).</p>
        <p><b>Import Map</b> (or just drop an image) sets a battle-map image as the background; Universal VTT files (<code>.uvtt</code>, <code>.dd2vtt</code>, <code>.df2vtt</code>) bring walls, doors, and lights along. The <b>Map image</b> controls set opacity and placement — X/Y/width/height in grid cells, so a map section can occupy part of a larger grid for composite maps. Auto-wall detection offers to trace walls from an imported image. Dropping a second image adds it as a movable overlay object rather than replacing the background.</p>
        <p>The <b>? Help</b> button lists every keyboard shortcut. Fog of war supports manual reveal and automatic line-of-sight; both carry into live play.</p>
      </section>

      <section id="vtt">
        <h2>Playing on the VTT</h2>
        <p>Start a session from a campaign, load a saved map and encounter, and run initiative with the tracker. Player-controlled tokens see through line-of-sight fog; walls and closed doors block vision. Any token can carry a <b>light source</b> (tap the token → cycle torch/lantern/sunrod) that illuminates for the whole table. Trap tokens stay hidden until revealed or sprung.</p>
        <p>Players connect from their own devices, move their tokens, and roll from their sheet's power cards — attacks, damage, and healing surge prompts flow through the shared session. The Cards panel shows your power cards at the table with your numbers baked in. A DM's own characters load too, so solo play and DMPCs work without a second account.</p>
      </section>

      <section id="messages">
        <h2>Messages</h2>
        <p>Each campaign has private conversations between its members: direct ones between two people, groups, and one for the DM team. Open them from the campaign's <b>Messages</b> tab, from the envelope beside the notification bell (recent conversations from every campaign, and <b>Open all messages</b> for the full page), or from the <b>Msgs</b> panel at the tabletop. Only the people in a conversation can read it. The DM does not see players' conversations with each other.</p>

        <h3>Starting a conversation</h3>
        <p><b>New message</b> lists the members you can write to, and says why for the ones you can't. <b>Message the DM</b> (on the campaign page, and in the tabletop's top bar or Msgs panel for players) opens your conversation with the DM. There is one conversation per pair of people, so writing again picks up where you left off.</p>
        <p><b>Groups</b> have a title. The DM and co-DMs can start one with anyone; players can start one with the DM and other players when the DM allows it (see below). Whoever started a group, and the DM team, can rename it and add or remove people while they're in it. Anyone can leave a group.</p>
        <p>The <b>DM team</b> conversation holds the DM and every co-DM. Promoting someone to co-DM adds them to it, and demoting them takes them out. Spectators whose chat is on can write to the DM team only.</p>

        <h3>Writing</h3>
        <p>Enter sends and Shift+Enter starts a new line. A message holds up to 4,000 characters and up to 4 attachments: JPEG, PNG, WebP or GIF images, or PDFs, 10 MB each (images are resized to 2,048 pixels on the long side before upload). You can reply to a message, react with one of six emoji, mention someone with <code>@name</code> (a mention reaches them even in a conversation they muted), and share a handout, a compendium entry or one of your characters as a card. When the DM shares a handout, the people in the conversation are given access to it. You can edit your own messages (they show "edited") or delete them at any time.</p>

        <h3>At the tabletop</h3>
        <p>In the chat, <code>/w name message</code> sends a private message. The name can be a member's username or one of their characters' names (the first name is enough); put a name with spaces in quotes, like <code>/w "Mira Stone" meet me upstairs</code>. If the name fits more than one person, the chat asks which one you meant. <code>/w DM message</code> reaches the DM. The DM and co-DMs can type <code>/note message</code> to write to the DM team. Your private lines from the current session appear in the chat with a lock; click one to open its conversation.</p>
        <p>In the Dice panel, switch the toggle to <b><UiGlyph name="lock" /> Roll to DM</b>: the roll happens on your screen and the result goes to your conversation with the DM (for the DM team, to the DM team conversation) instead of the shared dice log. Your roll history marks it "Sent to DM". Rolls for a hidden monster stay in the rolling DM's own history.</p>
        <p>When a message arrives while the Msgs panel is closed, a notice shows who it's from with an <b>Open</b> button. Messaging isn't available in Proving Grounds runs.</p>

        <h3>Keeping it quiet</h3>
        <p><b>Mute</b> a conversation to stop its notifications and leave it out of your unread count; mentions still come through, and an unread dot stays in the list. <b>Hide</b> takes a conversation off your list until its next message. "Seen" under your last message means the other person has opened the conversation since you sent it ("Seen by N" in a group, with the names on hover or tap).</p>

        <h3>The DM's setting</h3>
        <p>In the campaign's settings, <b>Players Can Message Each Other</b> is off by default. While it's off, players can write to the DM team but not to each other, and conversations between players stay readable but can't get new messages. A member the DM has turned chat off for can read their conversations but not send.</p>
        <p>Something that breaks the <router-link to="/content-policy">content policy</router-link>? Open the message's menu and choose <b>Report</b>. Only the site owner sees a reported message, which the site copies from the conversation itself; they can't open the rest of the conversation. Leaving a campaign takes you out of its conversations. The <router-link to="/privacy">privacy page</router-link> says what's stored and who can read it.</p>
      </section>

      <section id="cards">
        <h2>Power Card Studio</h2>
        <p>Build printable 4e power cards: search the compendium, write your own, or <b>import from a character</b>. With "Bake in the character's numbers" on, cards carry the character's real attack and damage math, inline values for phrases like "one-half your level", feat reminders, and follow-up powers granted by a parent. <b>Customize</b> on any card edits every line and can hide riders that don't apply to your character — hidden lines stay out of prints and exports. Save decks to the cloud, export single cards as PNG, or print the whole deck as a card sheet.</p>
      </section>

      <section id="import-export">
        <h2>Import &amp; Export</h2>
        <p>Character export (from the sheet) offers: print/PDF, WotC <code>.dnd4e</code> XML (Fantasy Grounds via converter, iPlay4e, legacy tools), Roll20 attribute values, Foundry VTT actor JSON, and <b>Heroic4e JSON</b> — a full snapshot that re-imports losslessly via the builder's Import button. Maps export as JSON (re-importable) or rendered images; encounters, traps, and skill challenges save to your prep library.</p>
        <p>The Heroic4e JSON is also the best thing to attach to a bug report — it lets the exact character be reproduced in minutes.</p>
        <p><b>Homebrew round-trip:</b> homebrew packs export as CBLoader <code>.part</code> files, so content authored here loads in the classic offline Character Builder too.</p>
        <p><b>Translations:</b> the compendium serves the official English data. Community translation of the underlying 4e dataset happens upstream in the
          <a href="https://github.com/mbutler/iws.mx-dnd" target="_blank" rel="noopener">IWS data project</a> — contributions there benefit every 4e tool, ours included; we don't fork the data.</p>
      </section>

      <section id="homebrew">
        <h2>Homebrew</h2>
        <p>Everything you make lives in a <b>pack</b> — a named collection with a description, tags, and a visibility setting. Packs hold powers, feats, items, monsters, races, classes, paths, and more. You need an account; the <b>Homebrew</b> page lists your packs under <b>My Packs</b>, packs you follow under <b>Subscribed</b>, and other people's public packs under <b>Browse</b>. Homebrew runs through the same rules engine as official content, so what you write is evaluated in the builder, not just displayed.</p>

        <h3>Creating an entry</h3>
        <p>Open a pack and pick from the <b>Add entry</b> row: Power, Feat, Item, Monster, Race, Class, Paragon Path, Epic Destiny, Background, Theme, Ritual, Trap, Hazard, Skill Challenge, Disease, or Companion. Every form has a name, a short description for list views, flavor text, a description, and a live preview of the finished card beside it. <b>Start from an existing …</b> at the top copies an official or homebrew entry into the form so you only edit what changed.</p>
        <p><b>Powers</b> take class, level, usage (at-will / encounter / daily), type, action, attack type, keywords, and the usual text lines — Target, Attack, Hit, Miss, Effect, Trigger, Requirement, Sustain Minor, Special. Keywords are mechanical, not decorative: Healing folds healing bonuses in, Weapon and Implement drive attack math, damage types meet resistances.</p>
        <p><b>Feats</b> take a tier, prerequisites, a Benefit, and <b>Automatic Bonuses</b> — a short list like "+2 Fortitude, +1 Athletics" that is applied to the character's math rather than only printed. A Benefit that states a resistance ("resistance to Radiant equal to 5 + one-half your level") is applied too. Prerequisites are read with the same grammar the official feats use: a feat the character does not qualify for is greyed out with the reason, and a sentence outside that grammar is shown as unverified rather than blocking the feat. <b>Items</b> take a magic-item type, rarity, slot, level, cost, and Property / Power / Critical text; an Enhancement Bonus and an Armor Bonus apply automatically when the item is equipped, and the Property box shows <b>Detected bonuses</b> chips for the wording it recognized. A homebrew weapon, armor, or implement either names the compendium item it is <b>built on</b> (proficiency, damage dice, weapon group, and armor bonus come from that base) or ticks <b>Applies as an enchantment</b>, which turns it into a template you put on any suitable base with the equipment step's <b>Enchant</b> button. A plain (non-magic) weapon or armor of your own is an Item Type too: <b>Plain weapon</b> takes damage dice, a weapon group, a weapon category, a proficiency bonus, range, properties and hands; <b>Plain armor or shield</b> takes the armor type, armor category, armor (or shield) bonus, check and speed. Either is listed with the compendium's gear and offered as the base when you add a magic weapon or armor. A plain weapon left without a weapon category uses the official weapon its name contains for proficiency — an "Elven Longbow" counts as a Longbow, so a "Weapon Proficiency (Longbow)" covers it.</p>
        <p><b>Races</b> take size, speed, vision, languages, ability bonuses, skill bonuses, and racial traits, and most of that is applied rather than printed. <b>Ability Bonuses</b> is read the way the books write it: "+2 Strength, +2 Intelligence or +2 Wisdom" gives the fixed +2 and puts the either/or up as a choice on the race step, exactly like a compendium race; "+2 to one ability score of your choice" offers all six. <b>Racial Traits</b> is one per line as "Name: description" — each line becomes a trait on the race step and the sheet, and a line that states a rule the engine knows is also applied: a resistance ("resistance to psychic damage equal to 5 + one-half your level", or "resist 5 lightning"), a skill-bonus list, and "You can use &lt;power&gt; as an encounter power", which grants that power if a power of that name is in the same pack. Anything else on the line stays text for the DM to adjudicate — vision beyond low-light and darkvision, blindsight, tremorsense, flight, and conditional or "once per encounter" wording are printed, not computed. <b>Classes</b> take role, power source, key abilities, hit points at first level and per level, healing surges, proficiencies, defense bonuses, class skills and how many are trained, and class features one per line as "Name: description" — use <code>|</code> between options to make a feature a choice. <b>Paragon paths</b> and <b>epic destinies</b> take prerequisites and level-gated features the same way; their powers are ordinary Power entries in the same pack with the path's name in the Class field, and they attach at their level automatically. <b>Start from an existing</b> path or destiny keeps the official one's features and powers by reference, each at its own level; a copy made before that (one whose Features box holds only the official feature ids) is read the same way, and opening it in the editor restores the link — save to keep it. The sheet's header and feature section name the path or destiny by its own name. <b>Counts As</b> names official races this one also counts as ("Dragonborn") — feats, paths and destinies that require one of them open to it; a class has the same box for classes ("Avenger, Assassin"). An <b>Internal ID</b> on an entry written here no longer switches these boxes off.</p>
        <p><b>Classes</b> take role, power source, key abilities, hit points at 1st level and per level, healing surges, defense bonuses ("+2 Fortitude"), class skills and how many to train, proficiencies, and <b>Class Features</b> as one feature per line, "Name: description". A line whose options are separated by | is a choice the builder offers ("Fighting Style: Sword Talent: +1 to hit | Axe Talent: +1 damage"); "(Level 5)" after a name gates the feature on that level; a line that states a rule the engine knows (a resistance, a skill-bonus list, "You can use &lt;power&gt; as an encounter power") is applied and the rest prints. The class's powers are Power entries in the same pack whose <b>Class</b> is the class's exact name — they appear in the Powers step by level and usage. The surest start is <b>+ Start from an existing class</b> at the top of the form: the copy of an official class keeps that class's real features, build and power picks, and the official class becomes its parent so its powers are offered too; edit from there. A class written from scratch gets features and feature choices but no Build pick (those are official entries). Anything the boxes do not cover — granting an official feat or power, a typed stat bonus, a line added to a power — is a row in the <b>Rules</b> section below the description.</p>
        <p><b>Monsters</b> and stat-block <b>companions</b> are built in the Monster Builder — the + Monster button sends you there, and its review step saves the finished block into a pack (creating one if you have none). Editing such an entry later reopens the Monster Builder rather than the generic form. A portrait uploaded in the Basics step is framed to a square first and saved with the monster (imported ones included) — it shows on the stat block and on its map tokens. The picker takes a PNG, JPEG, WebP or GIF of up to 25 MB; the framed square is saved as a WebP of 128–1024 pixels a side, under the 4 MB upload limit, and the Basics step says so beside the portrait. The remaining categories each get a small field set: rituals take casting time and component cost, traps and hazards take role, Perception DC, trigger, attack and countermeasures, skill challenges take complexity and primary skills, and so on.</p>
        <p>Inside a pack, <b>Move</b> copies or moves an entry to another of your packs, and a ⚑ count appears on any entry one of your characters is actually using — deleting that entry breaks those characters, so the count is your warning.</p>

        <h3>The rules editor</h3>
        <p>Below the description of every entry is a <b>Rules</b> section — optional bonuses, grants and card text that apply in the builder. It offers three kinds of rule.</p>
        <p><b>Stat bonus</b> takes the stat, a value like <code>+2</code>, a bonus type (untyped, Feat, Item, Power, Enhancement, Racial), and a condition (always, paragon tier, epic tier). The stat box suggests the buckets the sheet reads — AC, the three defenses, hit points, healing surges, speed, initiative, each skill, healing surge value. Stacking is the real 4e rule: two bonuses of the same type don't add, untyped ones always do. Example: a paragon feat that grants "+1 Reflex, Feat bonus, paragon tier (11+)" shows up on the sheet only from 11th level.</p>
        <p><b>Grant</b> attaches something to the character. Search for any official or homebrew power, feat, class feature, racial trait, or ritual, pick it, and set the type. Example: a homebrew race whose trait grants an encounter power — take Grant, search the power you wrote in the same pack, and it appears in the character's powers with no further wiring.</p>
        <p><b>Add text to power</b> puts one extra line on a power's card. Pick the power with the same search (official or homebrew), type the line, and it renders under this entry's name — <i>Mending Stride: The target can also shift 1 square as a free action.</i> — on the builder's cards, the sheet, the Power Card Studio and in a delve. It is a reminder, not a mechanic: in a delve the line is handed to the rules compiler, which reads it when the grammar covers the sentence and otherwise reports it as not automated, so you always know which you got. This is the same thing a CBLoader <code>&lt;modify&gt;</code> on a power does, and a <code>.part</code> file written that way imports straight into this row.</p>
        <p>Other <code>modify</code> rules — usually from a <code>.part</code> file: a power's Damage or Range, a Speed, a Special line — are kept but mostly not applied: the builder applies a few shapes (class skills, weapon-implements, a power's usage, an added keyword, an unarmed damage die, a "Close blast 3 or 5" choice, and long prose on a power, which prints under its card). Every other one the character has prints on the sheet under <b>Homebrew rules to apply by hand</b>, named by the entry that carries it — <i>Magic Missile: Damage → 2d4 (Arcane Focus)</i> — so a rule is never silently ignored. The list prints on every sheet layout (Responsive, Classic, Dense, Print and the custom print sheet). A paragon path or epic destiny copied before 0.8.347 and read from the character's save while the site is offline keeps the features it was saved with; that list then says to re-save the character once you are online.</p>
        <p>A value can be a plain <code>+2</code>, or <code>+HALF-LEVEL</code>, <code>+LEVEL</code>, <code>+ABILITYMOD(Con)</code>. A single value holds no arithmetic, so <i>5 + one-half your level</i> is two rows on the same stat — one <code>+5</code> and one <code>+HALF-LEVEL</code>. Damage resistances are a stat named <code>resist:radiant</code>, <code>resist:fire</code> and so on, and the stat box now suggests them.</p>
        <p><b>Internal ID</b>, under the entry's name, is optional and only matters if you want your pack's entries to reference each other the way CBLoader does. An entry with an id can be granted, required or modified <i>by that id</i> from any other entry in the same pack. It looks like <code>ID_MYPACK_RACE_1</code> — capitals, digits and underscores, starting with <code>ID_</code> — must be unique inside the pack, and cannot be an id the compendium already uses. Entries imported from a <code>.part</code> file already carry the id the file gave them, and it shows in this box.</p>
        <p>Rows validate as you type and a bad row blocks the save with the reason on it. Your structured fields — ability bonuses, speed, size, class hit points and proficiencies, a feat's Automatic Bonuses — are read whether or not you write rules here, so simple content needs no rules at all. A rule you write replaces the field-derived one for the same stat rather than stacking with it; everything else you entered still applies. An imported entry carrying rules the visual editor can't represent yet (choices, modifications) shows a note instead of the rows; those rules are preserved untouched.</p>

        <h3>Tweaking an official entry</h3>
        <p>The last button in the Add entry row is <b>+ Tweak an official entry</b>. A tweak doesn't create anything new — it adds your rules to an entry that already exists, for you and anyone subscribed to the pack. Everyone else still sees the printed version. Search the compendium for the feat, power, or class feature you want to change, pick it, name the tweak, and use the same <b>Rules to add</b> editor: stat bonuses and grants, applied on top of whatever the official entry already does. The tweak is saved in the pack as its own entry.</p>
        <p>The change shows on the official entry itself — in the compendium, the builder pickers, and on your sheet — for as long as the flask is on and the pack is enabled. To undo one: delete the tweak entry, switch the pack off under <b>Sources</b>, or turn the flask off.</p>
        <p>To let an existing feat, paragon path or epic destiny take <i>your</i> race or class, you don't tweak the feat — set <b>Counts As</b> on your race or class ("Dragonborn", or "Avenger, Assassin"). Everything that requires one of those then opens to characters of yours, in the pickers and on the sheet, the way a Revenant's past life or an Essentials subclass already does.</p>
        <p>Tweaks also arrive by importing a CBLoader <code>.part</code> file, which can do more than append: replace an official entry, strip rules from it, or hide it outright. That import shows a review screen first — how many elements will import, which ones <b>modify official</b> entries, which ones <b>override official</b> entries, duplicates inside the file, and any ids another of your packs already claims — and nothing lands until you confirm. Imported tweaks that replace or remove rather than add keep their imported rules exactly and are not editable here. Ones that <i>remove</i> or <i>hide</i> official content also pin a <b>Homebrew overrides</b> row with a <UiGlyph name="triangle-alert" /> at the top of the Sources panel, with one switch that disables all of them while leaving the packs installed.</p>
        <p>With more than one pack installed, <b>Pack diagnostics</b> on the Homebrew page scans them and reports two things: <i>conflicts</i>, where several packs define the same element and the last one loaded silently wins, and <i>overlaps</i>, where several packs modify the same official element and the changes stack.</p>

        <h3>Adding an option to Hybrid Talent</h3>
        <p>Hybrid Talent asks you to pick one class feature, and that list is built from your two hybrid classes — so a new feature written into a homebrew feat of your own will never show up there. Tweak the feat instead:</p>
        <ol>
          <li>Open your pack under <b>Homebrew</b> and choose <b>+ Tweak an official entry</b>.</li>
          <li>Search for <b>Hybrid Talent</b> and pick it. The tweak names itself after it.</li>
          <li>Under <b>Rules to add</b>, choose <b>+ Grant</b>, search for the class feature you want to offer, and pick it. The kind beside it should read <i>Class Feature</i>.</li>
          <li>Save. Add one Grant for each option you want to offer.</li>
        </ol>
        <p>From then on, any character of yours — or of anyone subscribed to the pack — who takes Hybrid Talent sees your feature in the pick, marked <b>homebrew</b>, beside the ones the two hybrid classes offer. It is not handed over for free: it lands when you choose it, exactly like the printed options, and you can swap to a different option later.</p>
        <p>Two things to know. The tweak only applies while homebrew is turned on in <b>Sources</b>. And anyone who isn't subscribed to your pack sees the printed Hybrid Talent, untouched. Only grants of class features are read this way; a tweak's other rules apply as they always did.</p>

        <h3>Using homebrew around the site</h3>
        <p>The <b>flask</b> in the header is the master switch: off, homebrew is hidden everywhere. The <b>Sources</b> panel (the filter icon) lists your packs and homebrew sources in their own Homebrew group, each with its own checkbox, so you can keep a pack installed but out of one character's build.</p>
        <p>In the <b>builder</b>, homebrew merges into the normal pickers, labelled with the pack it came from. In the <b>compendium</b>, browsing a category puts a <b>Your homebrew</b> divider above <b>Official content</b>, and each homebrew row carries an <b>HB</b> badge naming its pack. On the <b>sheet</b>, homebrew is computed like official content. In the <b>Power Card Studio</b>, searches find your homebrew powers, and <b><UiGlyph name="hammer" /> Save to Homebrew</b> turns the card you're editing into a power entry in a pack — the builder's power picker then offers it.</p>
        <p>For the table: the Encounter Builder has a <b>Your Homebrew Monsters</b> panel listing every stat block in your packs, so a homebrew encounter saves and loads into a VTT session like any other, and a pack of stat blocks prints in one go with <b><UiGlyph name="printer" /> Print stat blocks</b>. Characters built with homebrew play normally on the VTT; the party panel marks them with a flask, and warns when a character uses packs the campaign hasn't approved. A campaign's <b>Settings</b> has an <b>Allow Homebrew</b> switch, and the dashboard's campaign-homebrew card lets the DM attach packs that players can subscribe to in one click. In the <b>Proving Grounds</b>, runs are scored on two boards — Official for runs where every sheet is official content, Homebrew for the rest — and the run card tells you which before you start.</p>

        <h3>DM-only homebrew and gifts</h3>
        <p>Any entry can be kept to the DM — an item, a monster, a power, a race, a class, anything. On the entry's form, <b>Who sees it</b> is <i>Players see it</i> or <i>DM only</i> (items also have <i>Pack default</i>); on the pack page each entry of yours has a <b><UiGlyph name="lock" /> DM / <UiGlyph name="eye" /> All</b> toggle, and <b>Hide from players</b> / <b>Show to players</b> act on every entry the category filter shows. The pack's <b>Edit</b> form has <b>Hide this pack's items from players</b>, which makes DM only the default for every <i>item</i> that doesn't say otherwise. A DM-only entry can be read only by you (the pack's owner) and the co-DMs of your campaigns: the site's security rules refuse it to everyone else, so it is missing from their builder, sheet item search, compendium, the pack page (whose entry count leaves it out) and a link to it reads <i>Entry not found</i>. The pack page marks yours <b>DM only</b>.</p>
        <p>A campaign of yours can lift that. Its <b>Settings</b> tab has a <b>Hidden Homebrew</b> group: <b>Reveal everything hidden</b> opens the DM-only entries of your own packs to the campaign's players, or tick a single pack or single entries. Opening your campaign page keeps the permissions in step, and a player who joins a revealing campaign can read at once. To hand one item to one character instead, use <b>Give item…</b> on the campaign's Overview tab, <b><UiGlyph name="gift" /> Homebrew…</b> on a character in the table's party panel, or the table's <b><UiGlyph name="backpack" /></b> item browser (any item, compendium or homebrew): pick the character and the item, DM-only ones included, and add a note if you like. The player gets a toast and sees the gift on the campaign page and at the top of the builder for that character; <b>Accept</b> puts the item in the character's inventory — carried, taken free so it costs no gold — and copies the item into the character's save, so the sheet, the table and the Proving Grounds read it even though the player still can't open your pack. They equip it from the Gear step like anything else. If the character was open in another tab whose save drops the item, the builder or the sheet puts it back the next time it opens the character. <b>Decline</b> leaves the character alone. The card on the Overview tab shows you each gift's answer, and <b>Take back</b> withdraws one that is still waiting. Players have the <b><UiGlyph name="backpack" /></b> browser at the table too: it adds a find to their own character, carried. In a delve it only looks items up — a delve plays copies of the characters.</p>
        <p>Honest limits. Only your own packs can be revealed by your campaigns; a hidden entry in somebody else's pack stays theirs. A reveal reaches a player within a minute or so (or at their next page load). And a gift copies the item as it is when you give it; editing the item afterwards reaches that character only if the player can read the pack and uses the builder's <b>Update character</b> banner.</p>

        <h3>Sharing and subscribing</h3>
        <p>A pack is <b>private</b> (only you), <b>unlisted</b> (anyone with the link), or <b>public</b> (listed in Browse and subscribable). Unlisted and public packs get a <b>Copy Share Link</b> button. Subscribing doesn't copy the pack — the author's later edits reach you — and its content joins your pickers alongside your own. Browse sorts by most recent or most subscribers. Uploads must be your own homebrew, or content permitted under the Fan Content Policy.</p>

        <h3>Import and export</h3>
        <p><b>Export JSON</b> writes the whole pack in our own format, which re-imports here intact. <b>Export .part</b> writes a CBLoader custom-content file, so what you author here loads in the classic offline Character Builder — monsters and companions are skipped, since CBLoader is character-side only. <b>Import Pack</b> on the Homebrew page accepts both, plus <code>.part</code>/<code>.xml</code> files from elsewhere, which go through the review screen described above. Imports are capped at 500 elements per file, and a file that is mostly official game data is refused rather than imported.</p>

        <h3>Importing a CBLoader .part file</h3>
        <p>A <code>.part</code> file written for CBLoader imports whole. Use <b>Import Pack</b> on the Homebrew page and pick the file; the review screen lists what will land and nothing is saved until you confirm.</p>
        <p><b>What is read.</b> Every <code>&lt;RulesElement&gt;</code> in the file, with its <code>name</code>, its <code>type</code> and its <code>internal-id</code>. Its <code>&lt;specific&gt;</code> fields become the entry's fields, the loose text between the tags becomes its description, <code>&lt;flavor&gt;</code> becomes its flavour, and <code>&lt;print-prereqs&gt;</code> becomes the prerequisite line the builder shows and now enforces. Its whole <code>&lt;rules&gt;</code> block is kept as written: <code>statadd</code>, <code>grant</code>, <code>select</code>, <code>modify</code>, <code>replace</code>, <code>textstring</code>, <code>drop</code> and <code>suggest</code>. A race's <code>&lt;select type="Race Ability Bonus" Category="Intelligence|Wisdom"/&gt;</code> becomes the same either/or pick a compendium race offers; its <code>&lt;grant&gt;</code> of a RacialTrait element finds that element in the same pack by id, and a trait that grants a Racial Utility power finds the power the same way. Element types the pickers don't list — Racial Trait, Class Feature, Build, Deity — import as <b>components</b>: fully preserved and reachable by id, just not offered in a picker of their own. A race whose Size, Vision, Speed or Languages sit only in <code>&lt;specific&gt;</code> and not in its rules gets those filled in; anything its rules DO say wins. A <code>type="Weapon"</code> element with Damage and Group (and no Magic Item Type) is a plain weapon: it is listed under Weapons and offered as the base when you add a magic weapon, and it keeps its dice, range, Weapon Category, Hands Required and Properties ("Small", "Load Free"). A weapon with no Weapon Category is tied to an official weapon for proficiency: by its <code>&lt;Category&gt;</code> when that names an official weapon's id (<code>ID_FMP_WEAPON_40</code> is the Longbow, the Character Builder's own way of saying "this is a longbow"), otherwise by the official weapon name its name contains ("Quillwood Longbow"). A magic weapon whose Weapon line names one weapon ("Longbow") goes on a custom weapon whose name contains it. A <code>type="Armor"</code> element with an Armor Type and an Armor or Shield Bonus is plain armor, offered as the base for magic armor. Group and the Enhancement line are read under CBLoader's names (<code>Group</code>, a prose <code>Enhancement</code> like "+2 attack rolls and damage rolls") as well as the editor's (<code>Weapon Group</code>, <code>Enhancement Bonus</code>).</p>
        <p><b>What is not read.</b> <code>MassAppend</code> is counted and skipped. Any other element type is kept as a component rather than understood. Power attack and effect lines, item powers and the prose of rituals, backgrounds and themes stay text, exactly as for hand-authored entries — they render everywhere, the table adjudicates them. A prerequisite sentence outside the printed grammar the official feats use is shown and marked as unverified rather than blocking the feat.</p>
        <p><b>Internal ids.</b> Each imported entry keeps the id the file gave it and shows it in the <b>Internal ID</b> box, so grants, prerequisites and <code>modify</code> rules that name it by id resolve inside the pack exactly as they did in CBLoader. A hand-authored entry can claim an id in that same box and be referenced the same way. An id the compendium already owns is refused — overriding official content is what a <code>.part</code>'s own replace directive is for, and should not happen from a typo.</p>

        <h3>Limits and troubleshooting</h3>
        <p>What the engine automates today: the stat bonuses and grants you write in the Rules section; a race's ability and skill bonuses, speed, size, vision, and languages; a class's hit points, surges, defense bonuses, recognized proficiencies, skills, and features; a feat's Automatic Bonuses; an item's enhancement and armor bonus and the property wording it recognizes. What stays text: power attack and effect lines, item powers, and the prose of rituals, backgrounds, themes, traps, and skill challenges. Text still renders on cards, sheets, and the VTT — the table adjudicates it.</p>
        <p>Prerequisites you type on a feat, paragon path or epic destiny are judged with the official feats' grammar: a feat the character does not qualify for cannot be taken (unless prerequisites are switched off), and a path or destiny it does not qualify for is hidden until <b>Show all</b> and greyed with the reason there. A line outside that grammar is shown as unverified rather than blocking the pick. A homebrew class meets a prerequisite that names another class only through its <b>Counts As</b> box. The rules editor writes bonuses, grants and added power text only: a rule that depends on a condition beyond tier, or that offers a choice between options, is still import territory.</p>
        <p>If new content doesn't appear: check the flask, then check the pack's checkbox under Sources; a pack created or imported in another tab appears after a reload. If <b>Saving…</b> never finishes, the sync connection is likely blocked (private windows, VPNs, and strict content blockers all do this) — your text stays in the form, and the save may still complete on its own, so check the pack before retyping. If two packs fight over the same element, the last one loaded wins; Pack diagnostics names them.</p>
      </section>

      <section id="help">
        <h2>Getting help</h2>
        <p>Every page with a tour offers it on first visit. The map editor's <b>? Help</b> lists shortcuts. Found a bug or missing rule? Use the in-app bug reporter (bottom of the page) or the community Discord — reports there routinely turn into fixes within a day or two. When reporting character math, attach the Heroic4e JSON export.</p>
      </section>
    </main>
  </div>
</template>

<style scoped>
.guide-page { max-width: 860px; margin: 0 auto; padding: var(--space-6) var(--space-4) var(--space-8); }
.guide-header h1 { font-size: var(--text-3xl); margin-bottom: var(--space-1); }
.guide-sub { color: var(--text-secondary); margin-bottom: var(--space-4); }
.guide-sub a { color: var(--accent-gold); }

.guide-toc { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: var(--space-6); }
.toc-link {
  padding: 3px 12px; border-radius: 999px; font-size: var(--text-xs); cursor: pointer;
  background: var(--bg-surface); border: 1px solid var(--border-primary); color: var(--text-secondary);
}
.toc-link:hover { border-color: var(--accent-gold); color: var(--text-primary); }

.guide-body section { margin-bottom: var(--space-6); scroll-margin-top: 70px; }
.guide-body h2 {
  font-size: var(--text-xl); color: var(--accent-gold);
  border-bottom: 1px solid var(--border-subtle); padding-bottom: var(--space-1);
  margin-bottom: var(--space-2);
}
/* Long sections (Homebrew) carry subsections — quieter than an h2 so the
   table of contents still reads as one level. */
.guide-body h3 {
  font-size: var(--text-base); color: var(--text-primary);
  margin: var(--space-4) 0 var(--space-1);
}
.guide-body p { line-height: 1.65; color: var(--text-primary); margin-bottom: var(--space-2); }
.guide-body code {
  background: var(--bg-surface); border: 1px solid var(--border-subtle);
  border-radius: var(--border-radius-sm); padding: 0 5px; font-size: 0.9em;
}
.guide-body a { color: var(--accent-gold); }
.toc-link:focus-visible { outline: 2px solid var(--accent-gold); outline-offset: 2px; }
</style>
