/**
 * What Discord says about the site's bot application, read-only: is it public, where interactions go, how it installs,
 * and which slash commands are registered. Prints no secret.
 *
 *   DISCORD_BOT_TOKEN=... node scripts/discord-app-status.mjs
 *
 * The token comes from env ONLY (Secret Manager `DISCORD_BOT_TOKEN`) — never from the repo, never printed.
 */
const TOKEN = (process.env.DISCORD_BOT_TOKEN || '').trim();
if (!TOKEN) { console.error('Set DISCORD_BOT_TOKEN first.'); process.exit(1); }
const api = async (path) => {
  const res = await fetch(`https://discord.com/api/v10${path}`, { headers: { Authorization: `Bot ${TOKEN}` } });
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.json();
};
const app = await api('/applications/@me');
console.log(JSON.stringify({
  id: app.id,
  name: app.name,
  bot_public: app.bot_public,
  bot_require_code_grant: app.bot_require_code_grant,
  interactions_endpoint_url: app.interactions_endpoint_url ?? null,
  install_params: app.install_params ?? null,
  integration_types_config: app.integration_types_config ?? null,
  approximate_guild_count: app.approximate_guild_count ?? null,
  flags: app.flags ?? null,
}, null, 2));
const cmds = await api(`/applications/${app.id}/commands`);
console.log(`commands (${cmds.length}): ${cmds.map(c => '/' + c.name).join(', ')}`);
const heroic = cmds.find(c => c.name === 'heroic');
console.log(heroic ? `/heroic subcommands: ${(heroic.options || []).map(o => o.name).join(', ')}` : '/heroic is NOT registered');
