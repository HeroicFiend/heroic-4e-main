import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

export async function hashFile(filePath: string): Promise<string> {
  const data = await readFile(filePath);
  return createHash('sha256').update(data).digest('hex');
}

export function hashString(data: string): string {
  return createHash('sha256').update(data, 'utf-8').digest('hex');
}
