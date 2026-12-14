import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {parseCompendiumMonster} from '../../../client/src/utils/compendiumMonster.js';
import {monsterSetupFrom} from '../../src/combat/compileMonster.js';

const row=JSON.parse(fs.readFileSync(new URL('./fixtures/pass44-damage-knight-accordant.json',import.meta.url),'utf8'));

test('pass44-damage importer retains untyped base and typed extra separately',()=>{
 const p=parseCompendiumMonster(row.source)!.powers.find(p=>p.name==='War Pick')!;
 const packet=p.hitDamagePacket;
 assert.ok(packet);assert.deepEqual(packet.parts,[{expression:'1d8+6',types:[]},{expression:'3',types:['force']}]);
 assert.deepEqual(packet.criticalParts,[{expression:'1d8+14',types:[]},{expression:'3',types:['force']}]);
 assert.match(packet.remainder,/the target is marked/);
});

test('pass44-damage unknown suffix is retained verbatim',()=>{
 const source={...row.source,description:row.source.description.replace('and the target is marked.','and the target is marked; the target enters an undefined phase.')};
 const p=parseCompendiumMonster(source)!.powers.find(p=>p.name==='War Pick')!;
 assert.match(p.hitDamagePacket?.remainder??'',/undefined phase/);
});

test('pass44-damage rejects conditional base qualifier without discarding source',()=>{
 const source={...row.source,description:row.source.description.replace('1d8+6 plus 3 force damage','1d8+6 while bloodied plus 3 force damage')};
 const p=parseCompendiumMonster(source)!.powers.find(p=>p.name==='War Pick')!;
 assert.equal(p.hitDamagePacket,undefined);assert.match(p.hitEffect??'',/while bloodied/);
});

test('pass44-damage existing mark diagnostic remains visible independently of damage',()=>{
 const m=parseCompendiumMonster(row.source)!;const s=monsterSetupFrom(m,{id:'pass44-damage-mark',pos:{x:3,y:2,elev:0}});
 assert.ok((s.powers.find(p=>p.name==='War Pick')!.notAutomated??[]).some(n=>/marked/.test(n)));
});
