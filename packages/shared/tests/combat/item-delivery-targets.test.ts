import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {compileItem,compileItemPower} from '../../src/combat/compileItemPower.js';
import {compilePcPower} from '../../src/combat/compilePcPower.js';
import {parseTargetCreatureTypes} from '../../src/rules/targetLine.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,power,runner} from './harness.js';
import type {EncounterSetup,AreaSpec} from '../../src/combat/types.js';
const ctx={level:10,abilities:{str:18,con:16,dex:14,int:20,wis:22,cha:24}};
const rows=JSON.parse(fs.readFileSync(new URL('./fixtures/item-delivery-targets.json',import.meta.url),'utf8'));
for(const intro of ['','Attack: ','Make an attack: '])test(`standalone complete item attack: ${intro}`,()=>{
 const p=compileItemPower(`Power (Daily): Standard Action. ${intro}Close burst 2; targets enemies; Charisma vs. Reflex; Hit: 2d8 fire damage.`,'Test','',ctx);assert.deepEqual(p.def.area,{kind:'closeBurst',size:2});assert.equal(p.def.attack?.bonus,12);assert.equal(p.def.targets.filter,'enemy');assert.equal(p.def.hit[0]?.kind,'damage');assert.deepEqual(p.notAutomated,[]);
});
test('canonical Blade of Bahamut attack delivery and bonus are restored',()=>{
 const row=rows.find((r:any)=>r.id==='ID_FMP_MAGIC_ITEM_1958');const p=compileItem({...row.source,id:row.id},ctx).powers[0].def;assert.deepEqual(p.area,{kind:'closeBlast',size:5});assert.equal(p.attack?.bonus,17);assert.equal(p.targets.filter,'enemy');
});
test('canonical Frost Brand explicit Attack delivery uses weapon level',()=>{
 const row=rows.find((r:any)=>r.id==='ID_TIV_MAGIC_ITEM_MORDS_MAG_EMP_02-4');const p=compileItem({...row.source,id:row.id},ctx).powers[0].def;assert.deepEqual(p.area,{kind:'closeBlast',size:3});assert.equal(p.attack?.bonus,26);assert.equal(p.targets.filter,'creature');
});
for(const [text,types] of [['Each undead creature in burst',['undead']],['one undead creature or a demon',['undead','demon']],['each dragon enemy in the blast',['dragon']],['undead',['undead']]] as Array<[string,string[]]>)test(`complete creature target: ${text}`,()=>assert.deepEqual(parseTargetCreatureTypes(text),types));
for(const text of ['one undead creature that is bloodied','one creature other than undead','one undead creature of your level or lower'])test(`unknown qualifiers are not partially interpreted: ${text}`,()=>assert.equal(parseTargetCreatureTypes(text),null));
test('canonical Turn Undead compiles its target restriction',()=>{
 const row=rows.find((r:any)=>r.id==='ID_FMP_POWER_146'),f=row.source.fields;const p=compilePcPower({id:row.id,name:row.source.name,keywords:['divine','implement','radiant'],target:f.Target,rangeLine:f['Attack Type'],attackLine:f.Attack,computedAttackBonus:10,hitLine:f.Hit,missLine:f.Miss,usage:'Encounter',actionType:'Standard Action'} as Parameters<typeof compilePcPower>[0],ctx).def;assert.deepEqual(p.targets.predicate,{kind:'target.creatureType',any:['undead']});
});
for(const area of [{kind:'ranged',range:10},{kind:'closeBurst',size:3},{kind:'areaBurst',size:2,within:10}] as AreaSpec[])test(`type-only targets enforced in ${area.kind} and replay`,()=>{
 const p=power({id:'turn',name:'Type-only attack',area,attack:{kind:area.kind==='ranged'?'ranged':area.kind==='closeBurst'?'close':'area',vs:'will',bonus:20},targets:{count:area.kind==='ranged'?'one':'each',filter:'creature',predicate:{kind:'target.creatureType',any:['undead','demon']}},hit:[{kind:'damage',damage:{flat:5,type:['radiant']}}]});
 const s:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoRolls:{initiative:false},autoPlayerReactions:true},combatants:[pc('hero',{initiativeBonus:30,powers:[p],pos:{x:3,y:3,elev:0}}),monster('undead',{initiativeBonus:20,creatureType:['undead'],maxHp:40,pos:{x:5,y:3,elev:0}}),monster('living',{initiativeBonus:10,creatureType:['natural'],maxHp:40,pos:{x:5,y:4,elev:0}})]};const r=runner(createEncounter(structuredClone(s)));r.start();if(area.kind==='ranged')assert.equal(r.check({type:'UsePower',actorId:'hero',powerId:'turn',targetIds:['living']}).legal,false);r.d20(10);r.do({type:'UsePower',actorId:'hero',powerId:'turn',targetIds:['undead']});assert.equal(r.at('undead').hp,35);assert.equal(r.at('living').hp,40);assert.deepEqual(replayEvents(s,r.log,r.state.rngLog).state,r.state);
});
test('an OR between attack keywords is not labeled a compound event',()=>{
 const p=compileItemPower('Power (Daily): Immediate Reaction. Trigger: An enemy hits you with a melee or close attack. Effect: You gain 5 temporary hit points.','Defense','',ctx);assert.equal(p.notAutomated.some(n=>n.includes('Compound trigger')),false);
});
