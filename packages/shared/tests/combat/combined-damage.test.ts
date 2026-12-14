import {test} from 'node:test';
import assert from 'node:assert/strict';
import {matchingResistances,matchingVulnerabilities,resolveDamageIntake} from '../../src/rules/damageIntake.js';
import {parseEffectText} from '../../src/combat/effectText.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,power,runner} from './harness.js';
import type {EncounterSetup} from '../../src/combat/types.js';
const sum=(xs:Array<{value:number}>)=>xs.reduce((n,e)=>n+e.value,0);
const cases=[
 {name:'RC 224: lightning 10/thunder 5 resists five',resist:[{type:'lightning',value:10},{type:'thunder',value:5}],vulnerable:[],expected:10},
 {name:'missing one type gives no resistance',resist:[{type:'lightning',value:10}],vulnerable:[],expected:15},
 {name:'all resistance covers the missing type',resist:[{type:'lightning',value:10},{type:'all',value:3}],vulnerable:[],expected:12},
 {name:'highest all resistance covers both',resist:[{type:'lightning',value:10},{type:'all',value:12}],vulnerable:[],expected:3},
 {name:'vulnerability to the second type applies',resist:[],vulnerable:[{type:'thunder',value:5}],expected:20},
 {name:'overlapping vulnerability does not add',resist:[],vulnerable:[{type:'thunder',value:5},{type:'thunder',value:10},{type:'all',value:2}],expected:25},
 {name:'resistance and vulnerability both apply',resist:[{type:'lightning',value:10},{type:'thunder',value:5}],vulnerable:[{type:'thunder',value:5}],expected:15},
];
for(const c of cases)for(const reverse of [false,true])test(`${c.name}; reversed types=${reverse}`,()=>{
 const text=`The target takes 15 ${reverse?'thunder and lightning':'lightning and thunder'} damage.`;
 const parsed=parseEffectText(text,{who:'effect'});assert.deepEqual(parsed.notAutomated,[]);
 const setup:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoRolls:{initiative:false}},combatants:[pc('hero',{initiativeBonus:30,powers:[power({id:'packet',name:'Combined packet',action:'free',area:{kind:'ranged',range:10},effect:parsed.effects})],pos:{x:3,y:3,elev:0}}),monster('foe',{initiativeBonus:10,maxHp:100,pos:{x:4,y:3,elev:0},passives:{resist:c.resist,vulnerable:c.vulnerable}})]};
 const r=runner(createEncounter(structuredClone(setup)));r.start();r.do({type:'UsePower',actorId:'hero',powerId:'packet',targetIds:['foe']});assert.equal(r.at('foe').hp,100-c.expected);
 const replay=replayEvents(setup,r.log,r.state.rngLog);assert.deepEqual(replay.rejected,[]);assert.deepEqual(replay.state,r.state);
});
test('untyped resistance is not resistance to all damage',()=>{
 const entries=[{type:'untyped',value:10}];assert.deepEqual(matchingResistances(entries,'fire'),[]);assert.equal(sum(matchingResistances(entries,'untyped')),10);
});
test('combined resistance does not infer all coverage from a display label',()=>{
 assert.deepEqual(matchingResistances([{type:'fire',value:10,label:'all-consuming flames'}],['fire','cold']),[]);
 assert.equal(sum(matchingResistances([{type:'all',value:20,label:'petrified (resist 20)'}],['fire','cold'])),20);
});
test('duplicate vulnerability types and capitalization collapse to their highest value',()=>{
 assert.equal(sum(matchingVulnerabilities([{type:'Fire',value:5},{type:'fire',value:10},{type:'all',value:2}],['FIRE','fire'])),10);
});
test('explicit resistance house rule is retained for combined packets',()=>{
 assert.equal(sum(matchingResistances([{type:'fire',value:5},{type:'cold',value:10},{type:'all',value:3}],['fire','cold'],true)),8);
});
test('typed intake still modifies before halving and temporary HP',()=>{
 const result=resolveDamageIntake(15,{resistances:matchingResistances([{type:'fire',value:10},{type:'cold',value:5}],['fire','cold']),vulnerabilities:matchingVulnerabilities([{type:'cold',value:3}],['fire','cold']),halvings:[{label:'insubstantial'}],tempHp:2});assert.equal(result.final,4);assert.equal(result.tempHpConsumed,2);
});
