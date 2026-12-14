import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, rmSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

/**
 * CB data legitimately repeats specific names — two Property lines on an
 * item, two Requirement lines on a stance attack. Plain assignment dropped
 * every earlier occurrence (984 elements lost stat lines; migration 023
 * restored them). These tests pin the collision handling.
 */

async function parseSnippet(elementsXml: string) {
  // Dynamic import: the importer package resolves '@heroic4e/shared' via
  // ESM-only export conditions, which a static import from this
  // (CJS-context) test directory can't traverse.
  const { parseXmlFile } = await import('../../packages/importer/src/parsers/xml-parser.ts');
  const dir = mkdtempSync(join(tmpdir(), 'h4e-xml-'));
  const file = join(dir, 'snippet.xml');
  writeFileSync(file, `<?xml version='1.0' encoding='utf-8'?>\n<D20Rules game-system="D&amp;D4E">\n${elementsXml}\n</D20Rules>\n`);
  const out: any[] = [];
  try {
    await parseXmlFile(file, { onElement: (el) => { out.push(el); } });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return out;
}

test('duplicate Property specifics merge newline-joined (Deathcut shape)', async () => {
  const [el] = await parseSnippet(`
    <RulesElement name="Deathcut Test" type="Magic Item" internal-id="ID_FMP_MAGIC_ITEM_9999" source="Test">
      <specific name="Property"> Resist 5 necrotic. </specific>
      <specific name="Property"> Resist 5 poison. </specific>
    </RulesElement>`);
  assert.equal(el.specifics['Property'], 'Resist 5 necrotic.\nResist 5 poison.');
});

test('duplicate non-Property specifics space-prefix in document order', async () => {
  const [el] = await parseSnippet(`
    <RulesElement name="Stance Test" type="Power" internal-id="ID_FMP_POWER_9999" source="Test">
      <specific name="Requirement"> The power Test Stance must be active. </specific>
      <specific name="Requirement"> You must be wielding a light blade. </specific>
      <specific name="Hit"> 1[W] damage. </specific>
    </RulesElement>`);
  assert.equal(el.specifics['Requirement'], 'The power Test Stance must be active.');
  assert.equal(el.specifics[' Requirement'], 'You must be wielding a light blade.');
  assert.equal(el.specifics['Hit'], '1[W] damage.');
});

test('identical repeats and CB-authored spaced keys stay stable', async () => {
  const [el] = await parseSnippet(`
    <RulesElement name="Force Test" type="Power" internal-id="ID_FMP_POWER_9998" source="Test">
      <specific name="Hit"> 2d8 force damage. </specific>
      <specific name=" Hit"> 1d10 force damage. </specific>
      <specific name="Special"> Same text. </specific>
      <specific name="Special"> Same text. </specific>
    </RulesElement>`);
  assert.equal(el.specifics['Hit'], '2d8 force damage.');
  assert.equal(el.specifics[' Hit'], '1d10 force damage.');
  assert.equal(el.specifics['Special'], 'Same text.');
  assert.equal('  Special' in el.specifics, false);
});
