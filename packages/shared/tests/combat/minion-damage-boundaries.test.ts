import fs from 'node:fs';
import {test} from 'node:test';import assert from 'node:assert/strict';
import {compileMonster} from '../../src/combat/compileMonster.js';import {parseCompendiumMonster} from '../../../client/src/utils/compendiumMonster.js';
import {createEncounter} from '../../src/combat/setup.js';import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,minion,power,runner} from './harness.js';import type {EncounterSetup,Effect,MonsterSetup} from '../../src/combat/types.js';
function fight({hit=[{kind:'damage',damage:{flat:5,type:['acid']}}] as Effect[],miss=[] as Effect[],natural=15,weak=false,extra={} as Partial<MonsterSetup>}={}){
 const setup:EncounterSetup={seed:42,battlefield:arena(20,20),options:{mode:'delve',exploration:false,autoRolls:{initiative:false},autoPlayerReactions:true},combatants:[pc('hero',{initiativeBonus:30,pos:{x:3,y:3,elev:0},conditions:weak?[{kind:'weakened',duration:{kind:'untilEndOfEncounter'}}]:[],powers:[power({id:'attack',name:'Attack',area:{kind:'ranged',range:10},targets:{count:'one',filter:'enemy'},attack:{vs:'ref',bonus:20,kind:'ranged'},hit,miss})]}),minion('foe',{initiativeBonus:20,pos:{x:6,y:3,elev:0},...extra}),monster('sentinel',{initiativeBonus:0,pos:{x:15,y:15,elev:0}})]};
 const r=runner(createEncounter(structuredClone(setup)));r.start();r.d20(natural);r.do({type:'Attack',actorId:'hero',powerId:'attack',targetIds:['foe']});return {r,setup};
}
function replay(r:ReturnType<typeof runner>,setup:EncounterSetup){const x=replayEvents(setup,r.log,r.state.rngLog);assert.deepEqual(x.rejected,[]);assert.deepEqual(x.state,r.state);}
for(const resist of [0,4,5,10])test(`minion survives only when resistance absorbs the damage: resist ${resist}`,()=>{
 const {r,setup}=fight({extra:{passives:{resist:[{type:'acid',value:resist}]}}});assert.equal(r.at('foe').status.dead,resist<5);assert.equal(r.at('foe').hp,resist<5?0:1);replay(r,setup);
});
test('a zero-damage hit does not kill a minion',()=>{const {r,setup}=fight({hit:[{kind:'damage',damage:{flat:0,type:[]}}]});assert.equal(r.at('foe').status.dead,false);replay(r,setup);});
test('a weakened one-damage hit rounds down to zero and does not kill a minion',()=>{const {r,setup}=fight({weak:true,hit:[{kind:'damage',damage:{flat:1,type:[]}}]});assert.equal(r.at('foe').status.dead,false);replay(r,setup);});
test('explicit miss damage does not kill a minion, but a nondamaging miss condition applies',()=>{
 const {r,setup}=fight({natural:1,miss:[{kind:'damage',damage:{flat:5,type:[]}},{kind:'condition',condition:'slowed',duration:'eont'}]});assert.equal(r.at('foe').status.dead,false);assert.ok(r.at('foe').conditions.some(c=>c.kind==='slowed'));replay(r,setup);
});
test('ongoing damage on a miss is not installed on a minion',()=>{
 const {r,setup}=fight({natural:1,miss:[{kind:'ongoing',amount:5,type:'acid'}]});assert.equal(r.at('foe').conditions.length,0);r.endTurn();assert.equal(r.at('foe').status.dead,false);replay(r,setup);
});
test('shared ongoing damage on a miss leaves its nondamaging component',()=>{
 const {r,setup}=fight({natural:1,miss:[{kind:'saveGroup',conditions:['slowed'],ongoing:{amount:5,type:'acid'}}]});assert.deepEqual(r.at('foe').conditions.map(c=>c.kind),['slowed']);r.endTurn();assert.equal(r.at('foe').status.dead,false);replay(r,setup);
});
test('ongoing damage on a hit is also subject to minion resistance',()=>{
 const {r,setup}=fight({hit:[{kind:'ongoing',amount:5,type:'acid'}],extra:{passives:{resist:[{type:'acid',value:10}]}}});r.endTurn();assert.equal(r.at('foe').status.dead,false);assert.equal(r.at('foe').hp,1);replay(r,setup);
});
test('Wyrmling Vaporous Serpent uses its imported acid resistance',()=>{
 const entry=JSON.parse(fs.readFileSync(new URL('./fixtures/minion-resistance.json',import.meta.url),'utf8'));const compiled=compileMonster(parseCompendiumMonster(entry.source)!);assert.equal(compiled.setup.groupRole,'minion');
 const {r,setup}=fight({extra:{passives:compiled.passives}});assert.equal(r.at('foe').hp,1);assert.equal(r.at('foe').status.dead,false);replay(r,setup);
});
