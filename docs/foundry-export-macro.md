# Foundry world export macro

The site can import monsters, journals and scenes from a Foundry VTT world. It does not read Foundry's files on disk
(worlds from Foundry v11 on are stored as LevelDB). Instead the user runs the macro below inside their own world, and
it downloads one JSON file that the site's importer reads. The macro uses only documented Foundry API
(`Document#toObject`, `saveDataToFile`), so it works on Foundry v10 and later with any game system; the importer
reads documents in the shape of the `dnd4e` system.

## The macro

In Foundry, as the GM: create a new Macro of type Script, paste this, and execute it.

```js
// Heroic 4e world export
// Downloads one JSON file with your world's actors, items, journals,
// scenes, and roll tables. Nothing is modified or uploaded; the file
// saves to your browser's downloads.
const dump = {
  format: "heroic4e-foundry-export",
  version: 1,
  exportedAt: new Date().toISOString(),
  core: game.version,
  system: { id: game.system.id, version: game.system.version },
  world: { id: game.world.id, title: game.world.title },
  actors: game.actors.map(a => a.toObject()),
  items: game.items.map(i => i.toObject()),
  journals: game.journal.map(j => j.toObject()),
  scenes: game.scenes.map(s => {
    const o = s.toObject();
    delete o.thumb; // regenerated thumbnails, dead weight
    return o;
  }),
  tables: game.tables ? game.tables.map(t => t.toObject()) : [],
};
const name = `${game.world.id}-heroic4e-export.json`;
saveDataToFile(JSON.stringify(dump), "application/json", name);
ui.notifications.info(`Heroic 4e export saved as ${name} — ${dump.actors.length} actors, ${dump.scenes.length} scenes, ${dump.journals.length} journals.`);
```

## Importing the file

On the site the import is the "Foundry (beta)" button on the encounter builder page
(`packages/client/src/pages/EncounterBuilderPage.vue`). It opens
`packages/client/src/components/dmtools/FoundryImportDialog.vue`, where the user picks what to bring in.

| Foundry document | Becomes |
|---|---|
| NPC actor | a monster stat block in a homebrew monster pack |
| Journal | a draft page in a campaign's wiki (DM-only) |
| Scene | a map in My Maps with its walls, doors and lights, but no background image |
| Player character, hazard | counted and listed, not imported |

Notes on what the importer does:

- It recognises the file by `format === "heroic4e-foundry-export"` (`isFoundryExport`).
- An NPC's numbers are taken as Foundry saved them (defenses, attack bonuses) and used as they are. The `dnd4e` system
  keeps most sheet numbers as an object with a `base` and a worked-out `value`, and does not save every worked-out
  total; the header of `packages/client/src/utils/foundryImport.ts` says which numbers are read from where.
- Player characters are not built: Foundry does not record how a character was built, only its totals.
- A scene's background is a file path inside the user's Foundry data folder, so the map arrives without its image.
  The user can attach the art in the map editor or import the original Universal VTT file instead.
- An error in one document is collected and shown; it does not stop the rest of the import.
- Monsters kept in compendium packs rather than in the world are not in the export.

The parser is `parseFoundryExport` in `packages/client/src/utils/foundryImport.ts`. Its tests are
`tests/unit/foundry-import.test.ts`, which read the made-up sample documents in `tests/data/foundry/`.
