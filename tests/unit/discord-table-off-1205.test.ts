/**
 * 0.8.363: the campaign-to-Discord link shipped switched off on the live site. Both places it shows are behind one
 * switch, which is on in development or when the production environment sets VITE_DISCORD_TABLE=on.
 * 0.8.364: switched on (Dec 6 2026) once Discord's side was done — the interactions endpoint verified, `/heroic`
 * registered, the six posting functions deployed (docs/DISCORD-BOT.md). The switch stays one line: taking
 * VITE_DISCORD_TABLE=on out of the production environment file hides both places again.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { needsFiles } from './helpers/needs-files.ts';

const read = (p: string) => readFileSync(p, 'utf8');

test('one switch: on in development, and on the live site only because the production environment says so', needsFiles('packages/client/.env.production'), () => {
  const util = read('packages/client/src/utils/discordTable.ts');
  assert.match(util, /export const DISCORD_TABLE_LIVE: boolean = \(!!import\.meta\.env\.DEV \|\| \(import\.meta\.env\.VITE_DISCORD_TABLE as string \| undefined\) === 'on'\) && !!DISCORD_APP_ID;/);
  assert.match(read('packages/client/.env.production'), /^VITE_DISCORD_TABLE=on\s*$/m);
  // The application id has no built-in value; the live site supplies its own.
  assert.match(util, /export const DISCORD_APP_ID: string = \(import\.meta\.env\.VITE_DISCORD_APP_ID as string \| undefined\) \|\| '';/);
  assert.match(read('packages/client/.env.production'), /^VITE_DISCORD_APP_ID=\d{17,20}\s*$/m);
});

test('the DM settings section and the players\' card both sit behind the switch', () => {
  assert.match(read('packages/client/src/components/campaign/CampaignSettingsPanel.vue'), /<DiscordIntegrationPanel\s+v-if="DISCORD_TABLE_LIVE && /);
  assert.match(read('packages/client/src/pages/CampaignDashboardPage.vue'), /<DiscordTurnPingCard\s+v-if="DISCORD_TABLE_LIVE && /);
});
