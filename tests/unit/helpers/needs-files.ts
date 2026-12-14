/**
 * Test options for tests that read files a public copy of the repository does not carry
 * (other people's character files, the master-plan samples, the site's own build settings, DEPLOY.md).
 * Usage: test('name', needsFiles('tests/parity/files/Hunter_1.dnd4e'), () => { ... })
 * Paths are repository-root relative; the root is found from this file, not from the working directory.
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

export function missingFiles(...paths: string[]): string[] {
  return paths.filter(p => !existsSync(path.join(ROOT, p)));
}

export function needsFiles(...paths: string[]): { skip: false | string } {
  const missing = missingFiles(...paths);
  return { skip: missing.length === 0 ? false : `not in this copy: ${missing.join(', ')}` };
}
