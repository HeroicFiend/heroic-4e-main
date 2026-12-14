import type { TutorialDef } from '../composables/useTutorial.js';

export const TUTORIALS: Record<string, TutorialDef> = {
  'builder-intro': {
    id: 'builder-intro',
    name: 'Character Builder',
    steps: [
      {
        title: 'Welcome to the Character Builder',
        text: 'Build your D&D 4e character step by step. The tabs at the top walk you through each choice in order — race, class, abilities, skills, powers, feats, and equipment.',
        position: 'center',
      },
      {
        title: 'Step Navigation',
        text: 'Click any step name to jump directly to that section. A green checkmark means that step has enough information to proceed.',
        selector: '.step-nav',
        position: 'bottom',
      },
      {
        title: 'Live Build Summary',
        text: 'The right panel shows your complete character stats as you build. Every choice updates the preview instantly.',
        selector: '.builder-summary',
        position: 'left',
      },
      {
        title: 'Import an Existing Character',
        text: 'Already have a build? Click Import to bring in a .dnd4e file from the old Character Builder — your picks map over automatically — or a .heroic4e.json export.',
        position: 'center',
      },
      {
        title: 'Save & Share',
        text: 'Sign in and Save to keep your character in the cloud. From the character sheet you can copy a share link or a Discord-ready statblock — friends can even copy your build into their own builder.',
        position: 'center',
      },
    ],
  },

  'homebrew-create': {
    id: 'homebrew-create',
    name: 'Creating Homebrew',
    steps: [
      {
        title: 'Homebrew Packs',
        text: 'Homebrew content is organized into Packs. A pack can contain powers, feats, magic items, monsters, races, or classes — mix and match freely.',
        position: 'center',
      },
      {
        title: 'Create a New Pack',
        text: 'Click "New Pack" to get started. Give it a name, a short description, and choose who can see it: just you, friends, or the whole community.',
        selector: '.btn-new-pack',
        position: 'bottom',
      },
      {
        title: 'Adding Entries',
        text: 'Inside a pack, choose "Add Entry" and select a category. Fill in the fields on the left — the formatted preview updates on the right as you type.',
        position: 'center',
      },
      {
        title: 'Monsters for Your Campaigns',
        text: 'Monsters you create in the Monster Builder save into packs. Share a pack with your campaign and those monsters appear in the VTT encounter builder, ready to place.',
        position: 'center',
      },
      {
        title: 'Using Homebrew in the Builder',
        text: 'Turn on the Homebrew toggle in the header. Your subscribed packs will then appear alongside official content in the character builder.',
        selector: '.homebrew-toggle',
        position: 'bottom',
      },
    ],
  },

  'campaign-setup': {
    id: 'campaign-setup',
    name: 'Campaign Setup (DM)',
    steps: [
      {
        title: 'Your Campaign Dashboard',
        text: 'This is your hub for running a game. Track the party, share content, upload handouts, and launch the virtual tabletop — all from here.',
        position: 'center',
      },
      {
        title: 'Invite Your Players',
        text: 'Share the invite code (or the /join link) with your players. When someone joins, you get a notification — and they immediately appear in your party.',
        selector: '.invite-code',
        position: 'bottom',
      },
      {
        title: 'Party & Characters',
        text: 'Players share characters with the campaign from the Characters tab. Their live HP, conditions, and passive senses show up in your VTT party panel in real time.',
        position: 'center',
      },
      {
        title: 'Handouts & Materials',
        text: 'The Materials tab holds PDFs, images, and documents for your table. Share each file with the whole group or just certain players — the sneaky rogue can get the secret letter privately.',
        position: 'center',
      },
      {
        title: 'Launch the VTT',
        text: 'Click the VTT button to open the virtual tabletop. Load a map, place tokens, run initiative, and roll dice — all live with your players.',
        selector: '.btn--vtt',
        position: 'bottom',
      },
    ],
  },

  'vtt-basics': {
    id: 'vtt-basics',
    name: 'Virtual Tabletop Basics',
    steps: [
      {
        title: 'Welcome to the VTT',
        text: 'Run encounters with a live map, fog of war, initiative, dice, chat, and handouts — everything syncs to your players instantly.',
        position: 'center',
      },
      {
        title: 'Map Tools',
        text: 'The toolbar switches tools: Select, Pan, Measure (with 4e diagonal rules), and burst/blast templates. DMs also get fog reveal/hide and token placement. Press ⌨ in the top bar to customize every shortcut.',
        selector: '.vtt-toolbar',
        position: 'right',
      },
      {
        title: 'Side Panels',
        text: 'The buttons on the top right open panels — keep two open at once (Party + Initiative is a DM favorite). On phones they open from the bottom tab bar instead.',
        position: 'center',
      },
      {
        title: 'DMs: Encounters & Monsters',
        text: 'The Enc panel builds encounters with an XP budget. Search your shared monster packs or the full compendium by name, add monsters, and Place on Map. Click any monster token (or its row in the Tokens panel) to open its statblock and roll attacks.',
        position: 'center',
      },
      {
        title: 'Players: Your Character',
        text: 'The left rail opens your character drawer — powers as clickable cards, skills you can roll with one click, gear, and stats. Ongoing damage and saving throws prompt you automatically on your turn.',
        position: 'center',
      },
      {
        title: 'Dice & Privacy',
        text: 'Roll from the Dice panel or type expressions like "2d6+5". Switch the toggle to 🔒 Roll to DM and the roll goes to the DM as a private message instead of the shared log. In chat, /w name message goes to that person\'s private conversation with you; the rest of the table can\'t read either. Msgs holds all your conversations.',
        selector: '.vtt-sidebar',
        position: 'left',
      },
      {
        title: 'Everything Persists',
        text: 'HP, conditions, used powers, opened doors, loot taken, and the session log all survive disconnects. End a session mid-fight and pick it up next week exactly where you left off.',
        position: 'center',
      },
    ],
  },

  'map-editor': {
    id: 'map-editor',
    name: 'Map Builder',
    steps: [
      {
        title: 'Welcome to the Map Builder',
        text: 'Build D&D 4e battle maps fast: pick a theme, draw a room, and it dresses itself with floors, walls, props, and flickering lights.',
        position: 'center',
      },
      {
        title: 'Themes First',
        text: 'The theme deck is the fastest path: choose Crypt, Cave, Tavern, Keep, Sewer, or Forest Camp, then drag out a room. The Dressing control (Empty / Sparse / Full) sets how furnished it comes out. Prefer manual? Pick Plain and paint with the terrain palette.',
        selector: '.theme-deck',
        position: 'right',
      },
      {
        title: 'Rooms & Corridors',
        text: 'Draw rooms with the Room tool (O), then connect them with the Corridor tool (N) — corridors punch through walls and add doors at every crossing automatically.',
        position: 'right',
      },
      {
        title: 'Walls, Doors & Traps',
        text: 'Press W to draw walls and D for doors. Doors can be locked (with a DC) or trapped — name the trap, write its read-aloud text, and it springs the first time someone opens that door in play.',
        position: 'right',
      },
      {
        title: 'Interactive Objects',
        text: 'Press B for the Object Browser (4,700+ assets). Select any placed object to give it loot players can take, read-aloud text, a lever that opens a linked door, or a transition that carries the party to another map.',
        position: 'right',
      },
      {
        title: 'Lighting & Fog',
        text: 'Press L to place lights — themed rooms already glow with braziers and campfires. Toggle Lighting in the topbar to preview shadows, and use the fog tools (Q/X) to control what players can see.',
        position: 'right',
      },
      {
        title: 'Layer Tree',
        text: 'The right panel lists every wall, object, light, and token as a tree. Show/hide with the eye, lock layers, group items, and right-click for more options.',
        position: 'left',
      },
      {
        title: 'Focus Mode & Saving',
        text: 'The ⛶ Focus button gives the editor your whole screen. Maps auto-save to your browser and Save stores them to the cloud — share one to a campaign and it loads straight into the VTT.',
        position: 'center',
      },
      {
        title: 'Export Anywhere',
        text: 'Export produces a shareable PNG, Foundry VTT walls, or a Universal VTT (.dd2vtt) file for other tabletops. Press ? anytime for the full keyboard shortcut list.',
        position: 'center',
      },
    ],
  },

  // VTT first-run tours (0.8.016, born from a user's "there's no
  // instructions for anything"). DM and player see different tours —
  // their jobs at the table are different.
  'vtt-dm': {
    id: 'vtt-dm',
    name: 'Virtual Tabletop (DM)',
    steps: [
      {
        title: 'Welcome to your table',
        text: 'This is the live session view — everything you show here (maps, tokens, initiative, dice) syncs to your players in real time. They join from the campaign dashboard.',
        position: 'center',
      },
      {
        title: 'Maps',
        text: 'Load any map you\'ve saved in the Map Builder, or import one right here: drop an image or a Universal VTT file anywhere on the table, or use Import in this menu. Imports arrive in daylight — darkness is a Lighting choice, not a default.',
        selector: '.topbar-maps',
        position: 'bottom',
      },
      {
        title: 'Moving around',
        text: 'The ✋ tool pans with left-drag (middle-click drag and two-finger touch always pan, whatever tool is active). Scroll to zoom. Measure distances with the ruler, and place burst/blast templates with the target tool.',
        selector: '.vtt-toolbar',
        position: 'right',
      },
      {
        title: 'Panels run the game',
        text: 'Up to two panels at once. Enc builds and spawns monster groups, Party is your players — the 📍 next to each character places their token, portrait and all. Init runs the fight, and p42 has improvised DCs and damage one click away.',
        selector: '.topbar-panels',
        position: 'bottom',
      },
      {
        title: 'Tokens & art',
        text: 'Tokens linked to a saved character use their sheet portrait as art — players upload portraits on the character sheet. Monsters keep colored discs with initials, and everything drags with the select tool.',
        position: 'center',
      },
      {
        title: 'After the fight',
        text: 'The 🏆 button awards XP — it comes pre-filled with the last encounter\'s total and splits it across the party. Rests live next to it: ☕ refreshes encounter powers, 🌙 is a full extended rest for everyone.',
        selector: '.topbar-maps',
        position: 'bottom',
      },
      {
        title: 'You\'re set',
        text: 'Chat has quick dice at the bottom, the session log records everything (it can even draft your recap afterward), and the DM Screen under DM Tools has every mid-game lookup. Good hunting.',
        position: 'center',
      },
    ],
  },

  'vtt-player': {
    id: 'vtt-player',
    name: 'Virtual Tabletop (Player)',
    steps: [
      {
        title: 'Welcome to the table',
        text: 'Your view follows the DM\'s shared map. Your token is yours to drag; everything else updates live as the DM runs the session.',
        position: 'center',
      },
      {
        title: 'Moving around',
        text: 'The ✋ tool pans with left-drag (two-finger touch and middle-click drag always work). Scroll to zoom, and use the ruler to measure a charge before you commit to it.',
        selector: '.vtt-toolbar',
        position: 'right',
      },
      {
        title: 'Your powers & dice',
        text: 'Cards opens your power cards — tap one to use it, and attack rolls resolve against the targets you\'ve tapped on the map. Dice and Chat are here too; chat has a quick-dice row at the bottom.',
        selector: '.topbar-panels',
        position: 'bottom',
      },
      {
        title: 'Your character, live',
        text: 'HP, surges, second wind, and conditions track live in your HUD — and when the DM calls a rest, your powers refresh on their own. If you go down, death saves are a tap away. Fight well.',
        position: 'center',
      },
    ],
  },
};
