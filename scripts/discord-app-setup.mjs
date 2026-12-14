/**
 * The two settings of the site's Discord application the campaign link needs, set through Discord's API instead of
 * the developer portal (docs/DISCORD-BOT.md, "Owner setup"):
 *   1. Interactions Endpoint URL -> <SITE_ORIGIN>/api/discord/interactions (Discord sends a signed PING to it
 *      and saves only when the endpoint answers; slash commands then reach the API server).
 *   2. Guild install -> scopes `bot` + `applications.commands`, permissions 2147503104 (View Channels, Send Messages,
 *      Embed Links, Use Application Commands), so "Add App" from the bot's profile adds what the site's invite adds.
 *      The user-install setting is sent back as it was.
 * Safe to re-run. Prints no secret.
 *
 *   DISCORD_BOT_TOKEN=... node scripts/discord-app-setup.mjs
 *
 * SITE_ORIGIN comes from the environment or the site settings (scripts/lib/site-settings.mjs); without it the script
 * stops before calling Discord.
 */
import { requireSiteOrigin } from './lib/site-settings.mjs';

const TOKEN = (process.env.DISCORD_BOT_TOKEN || '').trim();
if (!TOKEN) { console.error('Set DISCORD_BOT_TOKEN first.'); process.exit(1); }
const ENDPOINT = `${requireSiteOrigin('discord-app-setup (the interactions endpoint is on the site)')}/api/discord/interactions`;
const GUILD_INSTALL = { scopes: ['bot', 'applications.commands'], permissions: '2147503104' };
const call = async (method, body) => {
  const res = await fetch('https://discord.com/api/v10/applications/@me', {
    method, headers: { Authorization: `Bot ${TOKEN}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} -> ${res.status} ${text.slice(0, 300)}`);
  return JSON.parse(text);
};
const before = await call('GET');
if (before.interactions_endpoint_url === ENDPOINT) console.log('interactions endpoint: already set');
else {
  const a = await call('PATCH', { interactions_endpoint_url: ENDPOINT });
  console.log(`interactions endpoint: ${a.interactions_endpoint_url}`);
}
try {
  const config = { ...(before.integration_types_config ?? {}), 0: { oauth2_install_params: GUILD_INSTALL } };
  const b = await call('PATCH', { integration_types_config: config });
  console.log(`guild install: ${JSON.stringify(b.integration_types_config?.['0']?.oauth2_install_params ?? null)}`);
} catch (e) {
  console.log(`guild install NOT changed (${String(e.message).slice(0, 200)}); the site's own invite link does not depend on it.`);
}
