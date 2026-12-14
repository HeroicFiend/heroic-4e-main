/**
 * 0.8.353 (U-VERIFY-BUILDER): this branch's API server, LOCAL, for the emulator check — buildApp + listen, WITHOUT
 * server.ts's boot migrations (they would apply this branch's pending SQL to the shared local compendium DB).
 * Env: PORT, DATABASE_URL (local DB), FIREBASE_PROJECT_ID + FIRESTORE_EMULATOR_HOST + FIREBASE_AUTH_EMULATOR_HOST.
 * Started and stopped by scripts/check-u-verify-builder-1106.mjs.
 */
import { loadConfig } from '../packages/server/src/config.ts';
import { initPool } from '../packages/server/src/db.ts';
import { buildApp } from '../packages/server/src/app.ts';

const config = loadConfig();
initPool(config.databaseUrl);
const app = await buildApp(config);
await app.listen({ port: config.port, host: '127.0.0.1' });
console.log(`u-verify api listening on ${config.port}`);
