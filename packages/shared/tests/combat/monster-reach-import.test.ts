import fs from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseCompendiumMonster} from '../../../client/src/utils/compendiumMonster.js';
import {compileMonster} from '../../src/combat/compileMonster.js';
import {createEncounter} from '../../src/combat/setup.js';
import {arena,pc,monster,runner} from './harness.js';
const entry=JSON.parse(fs.readFileSync(new URL('./fixtures/astral-dreadnought.json',import.meta.url),'utf8'));
const imported=parseCompendiumMonster(entry.source)!;
const compiled=compileMonster(imported);
const pincer=compiled.powers.find(p=>p.name==='Pincer Claw')!;
test('canonical old-format Reach 3 survives import and compilation',()=>assert.deepEqual(pincer.area,{kind:'melee',reach:3}));
for(const distance of [1,2,3,4])test(`Pincer Claw legality at ${distance} squares`,()=>{
 const r=runner(createEncounter({seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoRolls:{initiative:false,saves:true}},combatants:[monster('foe',{initiativeBonus:30,powers:[pincer],pos:{x:3,y:3,elev:0}}),pc('hero',{initiativeBonus:10,pos:{x:3+distance,y:3,elev:0}})]}));r.start();assert.equal(r.check({type:'UsePower',actorId:'foe',powerId:pincer.id,targetIds:['hero']}).legal,distance<=3);
});

for(const [replacement,expected] of [['Reach 2',2],['Melee 3',3],['When an enemy is within reach 3',1],['Threatening reach 3',1],['Reach 2 or Ranged 10',1]] as const)test(`range header versus prose: ${replacement}`,()=>{
 const variant={...entry.source,description:entry.source.description.replace('Reach 3',replacement)};
 const c=compileMonster(parseCompendiumMonster(variant)!);assert.deepEqual(c.powers.find(p=>p.name==='Pincer Claw')?.area,{kind:'melee',reach:expected});
});
