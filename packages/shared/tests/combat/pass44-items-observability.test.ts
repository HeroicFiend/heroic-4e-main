import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { compileItem } from '../../src/combat/compileItemPower.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { familyOf, isNoPlayEffect, residualFamilyOf, verdictOfNotes } from '../../src/combat/families.js';

const sources: Array<{id:string; name:string; level:number; fields:Record<string,string>; rulesText:string|null; description:string; propertySha256:string}> = JSON.parse(readFileSync(new URL('./fixtures/pass44-items-sources.json', import.meta.url), 'utf8'));
const bracers = sources.find(s => s.id === 'ID_CDJ_MAGIC_ITEM_40001')!;
const workaround = sources.find(s => s.id === 'ID_CDJ_MAGIC_ITEM_39510')!;
const ctx = { level:16, className:'assassin', abilities:{str:10,con:10,dex:18,int:10,wis:10,cha:10} };
// Source-derived oracle: class OR class-path attacks; >=3 OWN shrouds; natural 19-20.
// There is no bound stack-count predicate here. Preserve the entire obligation,
// emit no broadened modifier/trigger, and never claim a builder receipt.
function unresolved(text:string, builderRuleTags?:string[]) {
 const c = compileFeature({id:'pass44-items-case',name:'Assassination property',kind:'itemProperty',text,hasBuilderRules:!!builderRuleTags,builderRuleTags},ctx);
 assert.equal(c.verdict,'noted');
 assert.ok(c.notAutomated.length > 0);
 assert.ok(c.lines.some(l => l.text === text && l.verdict === 'noted'));
 assert.ok(!c.lines.some(l => l.verdict === 'automated' || l.verdict === 'noPlayEffect'));
 assert.deepEqual(c.modifiers,[]); assert.deepEqual(c.triggers,[]); assert.deepEqual(c.powers,[]);
 return c;
}
test('pass44 items: frozen source property hashes',()=>{
 for(const s of sources) assert.equal(createHash('sha256').update(s.fields.Property).digest('hex'),s.propertySha256);
});
test('pass44 items: full Bracers item publishes its unresolved combat clause',()=>{
 const c=compileItem(bracers,ctx);
 assert.equal(c.verdict,'noted'); assert.ok(c.notAutomated.length > 0);
 assert.ok(c.notAutomated.some(n=>n.includes(bracers.fields.Property)), 'public residual must include the complete unbound clause');
 assert.ok(c.lines.some(l=>l.kind==='itemProperty' && l.text===bracers.fields.Property && l.verdict==='noted'));
 assert.deepEqual(c.property?.modifiers,[]); assert.deepEqual(c.property?.triggers,[]);
 assert.deepEqual(c.powers,[]); assert.equal(c.critDieExpr,null);
 assert.equal(c.property?.verdict,'noted');
});
for(const [label,text] of [
 ['exact source',bracers.fields.Property],
 ['changed stack threshold',bracers.fields.Property.replace('three shrouds','four shrouds')],
 ['different owner',bracers.fields.Property.replace("from your assassin's shroud", "from another assassin's shroud")],
 ['unknown additional condition',bracers.fields.Property.replace(', you can', ' while a secret sign is visible, you can')],
 ['builder wording only in scope','Your assassin paragon path attacks score a critical hit on a roll of 19-20 against targets bearing at least three of your shrouds.'],
] as const) test(`pass44 items: ${label} cannot be silently builder-owned`,()=>{ unresolved(text); });
test('pass44 items: grant/select presence is not a binding receipt for shroud critical range',()=>{
 unresolved(bracers.fields.Property,['grant','select']);
});
test('pass44 items: residual classifiers must retain the critical-range obligation',()=>{
 assert.equal(residualFamilyOf(bracers.fields.Property),null);
 assert.equal(isNoPlayEffect(familyOf(bracers.fields.Property)),false);
 assert.equal(verdictOfNotes([bracers.fields.Property]),'noted');
});
test('pass44 items: Master of Secrets remains an unresolved dependency without invented grants',()=>{
 assert.equal(workaround.rulesText?.match(/Grant:/g)?.length,5);
 assert.match(workaround.description,/can't actually gain the \+5/);
 const c=compileItem(workaround,ctx);
 assert.equal(c.verdict,'noted'); assert.ok(c.notAutomated.length>0);
 assert.deepEqual(c.powers,[]); assert.deepEqual(c.property?.features,[]);
 assert.deepEqual(c.property?.modifiers,[]); assert.deepEqual(c.property?.triggers,[]);
 assert.ok(!c.lines.some(l=>l.via==='builder' || l.verdict==='automated'));
});
for(const text of ['You can retrain a power when you gain a level.', 'Choose a paragon path.', 'These bracers glow with a soft red light.']) {
 test(`pass44 items: benign descriptive/builder control: ${text}`,()=>{
  const c=compileFeature({id:'pass44-items-benign',name:'Control',kind:'itemProperty',text},ctx);
  assert.equal(c.verdict,'noPlayEffect'); assert.deepEqual(c.notAutomated,[]);
  assert.deepEqual(c.modifiers,[]); assert.deepEqual(c.triggers,[]);
 });
}
