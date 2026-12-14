/**
 * Register the bot's slash commands with Discord (roadmap E2).
 * Run ONCE after creating the Discord application (and again only when
 * the command list changes):
 *
 *   DISCORD_APP_ID=... DISCORD_BOT_TOKEN=... node scripts/discord-register-commands.mjs
 *
 * Credentials come from env ONLY — never from the repo.
 * Two descriptions name the site's host: SITE_ORIGIN from the environment or the site settings
 * (scripts/lib/site-settings.mjs); without it the script stops before calling Discord.
 */
import { requireSiteHost } from './lib/site-settings.mjs';

const APP_ID = process.env.DISCORD_APP_ID;
const BOT_TOKEN = process.env.DISCORD_BOT_TOKEN;
if (!APP_ID || !BOT_TOKEN) {
  console.error('Set DISCORD_APP_ID and DISCORD_BOT_TOKEN env vars first.');
  process.exit(1);
}
const SITE = requireSiteHost('discord-register-commands (two command descriptions name the site)');

const commands = [
  {
    name: 'lookup',
    description: 'Search the Heroic 4e compendium (powers, feats, items, monsters, anything)',
    options: [
      { type: 3, name: 'query', description: 'Name, IWS id (power463), or a pasted link', required: true, autocomplete: true },
    ],
  },
  {
    name: 'character',
    description: 'Show a public Heroic 4e character card',
    options: [
      { type: 3, name: 'link', description: `${SITE}/c/... link or character id`, required: true },
    ],
  },
  {
    name: 'roll',
    description: 'Roll dice: 2d6+3, d20+7, 4d6+1d8-2',
    options: [
      { type: 3, name: 'dice', description: 'Dice expression', required: true },
    ],
  },
  {
    name: 'dc',
    description: 'Easy / Moderate / Hard DCs for a level (Rules Compendium table)',
    options: [
      { type: 4, name: 'level', description: 'Level 1-30', required: true, min_value: 1, max_value: 30 },
    ],
  },
  {
    name: 'budget',
    description: 'Encounter XP budget for a party (DMG)',
    options: [
      { type: 4, name: 'party_size', description: 'Number of characters (1-12)', required: true, min_value: 1, max_value: 12 },
      { type: 4, name: 'level', description: 'Party level 1-30', required: true, min_value: 1, max_value: 30 },
    ],
  },
  {
    name: 'condition',
    description: 'Exact rules text for a condition or glossary term',
    options: [
      { type: 3, name: 'name', description: 'e.g. dazed, marked, healing surge', required: true, autocomplete: true },
    ],
  },
  {
    name: 'monster',
    description: 'Compact monster stat block',
    options: [
      { type: 3, name: 'name', description: 'Monster name', required: true, autocomplete: true },
    ],
  },
  {
    name: 'name',
    description: 'Generate NPC names',
    options: [
      { type: 3, name: 'race', description: 'e.g. dwarf, eladrin (default human)', required: false },
      { type: 4, name: 'count', description: '1-10 names (default 5)', required: false, min_value: 1, max_value: 10 },
    ],
  },
  {
    name: 'loot',
    description: 'The DMG treasure parcel set for a level',
    options: [
      { type: 4, name: 'level', description: 'Party level 1-30', required: true, min_value: 1, max_value: 30 },
    ],
  },
  {
    name: 'encounter',
    description: 'Random encounter from real monsters, fit to the DMG budget',
    options: [
      { type: 4, name: 'party_size', description: 'Number of characters (1-12)', required: true, min_value: 1, max_value: 12 },
      { type: 4, name: 'level', description: 'Party level 1-30', required: true, min_value: 1, max_value: 30 },
    ],
  },
  {
    name: 'random',
    description: 'A random compendium entry',
    options: [
      { type: 3, name: 'category', description: 'power, feat, item, monster, ritual, race, class, theme, background', required: false },
    ],
  },
  {
    name: 'level',
    description: 'Level at a glance: XP, DCs, monster XP, item price',
    options: [
      { type: 4, name: 'level', description: 'Level 1-30', required: true, min_value: 1, max_value: 30 },
    ],
  },
  {
    name: 'feedback',
    description: 'Where to report bugs and request features',
  },
  {
    name: 'help',
    description: 'What this bot can do',
  },
  // 0.8.363: a campaign bound to a DM's own server (packages/server/src/services/discordCampaign.ts).
  // Server channels only (contexts [0] = guild). Global like the rest, so it reaches every server the bot is invited to.
  {
    name: 'heroic',
    description: `Your ${SITE} campaign in this server`,
    contexts: [0],
    integration_types: [0],
    options: [
      { type: 1, name: 'turn', description: 'Whose turn it is, and the initiative order' },
      { type: 1, name: 'endturn', description: 'End your own turn when your character is up' },
      {
        type: 1, name: 'link', description: "DM: link a campaign here with the code from the campaign's settings",
        options: [
          { type: 3, name: 'code', description: 'The 8-character code from the campaign settings (Discord section)', required: true, min_length: 8, max_length: 12 },
          { type: 7, name: 'turns', description: 'Channel for turn pings (default: this channel)', channel_types: [0] },
          { type: 7, name: 'dice', description: 'Channel for dice rolls', channel_types: [0] },
          { type: 7, name: 'combat', description: 'Channel for combat lines', channel_types: [0] },
          { type: 7, name: 'events', description: 'Channel for table events (rests, XP, notes)', channel_types: [0] },
          { type: 7, name: 'chat', description: 'Channel for table chat', channel_types: [0] },
        ],
      },
      { type: 1, name: 'unlink', description: 'Stop posting the linked campaign here (server managers or the DM)' },
    ],
  },
];

// `--only heroic,help` registers just those. The PUT replaces the whole global list, so a later run without `--only`
// registers everything.
const onlyAt = process.argv.indexOf('--only');
const only = onlyAt > 0 ? new Set(String(process.argv[onlyAt + 1] || '').split(',').map(s => s.trim()).filter(Boolean)) : null;
const sending = only ? commands.filter(c => only.has(c.name)) : commands;
if (!sending.length) { console.error('--only matched no command.'); process.exit(1); }

const res = await fetch(`https://discord.com/api/v10/applications/${APP_ID}/commands`, {
  method: 'PUT',
  headers: {
    'Authorization': `Bot ${BOT_TOKEN.trim()}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify(sending),
});

if (res.ok) {
  const data = await res.json();
  console.log(`Registered ${data.length} command(s): ${data.map(c => '/' + c.name).join(', ')}`);
  console.log('Global commands can take up to an hour to appear in servers.');
} else {
  console.error(`Registration failed (${res.status}):`, await res.text());
  process.exit(1);
}
