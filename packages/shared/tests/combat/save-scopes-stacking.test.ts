import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createEncounter} from '../../src/combat/setup.js';
import {parseEffectText} from '../../src/combat/effectText.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,runner} from './harness.js';
import type {Effect,EncounterSetup,Modifier} from '../../src/combat/types.js';
function check(modifiers:Modifier[],expected:number,keywords:string[]=[],hp=100,effect?:Effect){
 const s:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoPlayerReactions:true,autoRolls:{initiative:false,saves:true}},combatants:[pc('hero',{initiativeBonus:30,maxHp:100,hp,modifiers}),monster('foe',{initiativeBonus:10})]};
 const r=runner(createEncounter(structuredClone(s)));r.start();r.do({type:'ApplyEffect',actorId:'host',sourceId:'foe',targetId:'hero',effect:effect??{kind:'condition',condition:'slowed',duration:{kind:'saveEnds'},data:{keywords}}});r.d20(7);r.endTurn();const saves=r.log.filter(x=>x.body.type==='SaveRolled').map(x=>x.body);assert.equal(saves.length,1);if(saves[0].type==='SaveRolled')assert.equal(saves[0].total,7+expected);const replay=replayEvents(s,r.log,r.state.rngLog);assert.deepEqual(replay.rejected,[]);assert.deepEqual(replay.state,r.state);
}
const mod=(value:number,type:Modifier['type']='power',extra:Partial<Modifier>={}):Modifier=>({source:`Bonus ${value}`,applies:'save',value,type,predicate:{kind:'always'},...extra});
test('same typed save bonuses use highest',()=>check([mod(2),mod(4)],4));
test('different typed save bonuses add',()=>check([mod(2),mod(4,'racial')],6));
test('distinct save penalties add despite legacy type',()=>check([mod(-2),mod(-4)],-6));
for(const matching of [false,true])test(`save keyword scope matches the saved effect: ${matching}`,()=>check([mod(3,'power',{against:{keyword:['fear']}})],matching?3:0,[matching?'fear':'poison']));
for(const bloodied of [false,true])test(`compound save predicates use condition keywords and self state: ${bloodied}`,()=>check([mod(3,'power',{predicate:{kind:'and',all:[{kind:'keyword',any:['poison']},{kind:'self.bloodied'}]}})],bloodied?3:0,['poison'],bloodied?40:100));
test('ongoing combined damage contributes both save keywords',()=>check([mod(3,'power',{against:{keyword:['necrotic']}})],3,[],100,{kind:'ongoing',amount:5,type:'fire and necrotic'}));
test('condition kind scopes a shared saving throw',()=>check([mod(3,'power',{predicate:{kind:'keyword',any:['dazed']}})],3,[],100,{kind:'saveGroup',conditions:['slowed','dazed']}));
for(const filter of [{attackType:['melee'] as const},{opportunity:true},{from:'target' as const}])test(`unknown saved effect metadata does not grant scoped bonus: ${JSON.stringify(filter)}`,()=>check([mod(3,'power',{against:filter as Modifier['against']})],0));
for(const matching of [false,true])test(`save modifier creature bound matches effect source: ${matching}`,()=>check([mod(3,'power',{vsId:matching?'foe':'hero',against:{from:'target'}})],matching?3:0));
test('printed fear saving throw bonus retains its scope and type',()=>{
 const parsed=parseEffectText('You gain a +3 power bonus to saving throws against fear effects until the end of your next turn.',{who:'effect'});assert.deepEqual(parsed.notAutomated,[]);const e=parsed.effects[0];assert.equal(e?.kind,'modifier');if(e?.kind==='modifier'){assert.equal(e.modifier.type,'power');check([{...e.modifier,predicate:e.modifier.predicate??{kind:'always'}}],3,['fear']);check([{...e.modifier,predicate:e.modifier.predicate??{kind:'always'}}],0,['poison']);}
});

for(const [name,mods,base,expected] of [
 ['typed highest',[mod(2),mod(4)],0,4],
 ['base plus death-specific',[mod(3,'feat',{predicate:{kind:'keyword',any:['death']}})],2,5],
 ['fear bonus excluded',[mod(4,'power',{against:{keyword:['fear']}})],0,0],
 ['negative bonus',[mod(-2)],0,-2],
] as Array<[string,Modifier[],number,number]>)test(`death saves use shared scoped stacking: ${name}`,()=>{
 const s:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'table',exploration:false,autoRolls:{initiative:false}},combatants:[pc('hero',{initiativeBonus:30,modifiers:mods,saveBonus:base}),monster('foe',{initiativeBonus:10})]};const r=runner(createEncounter(structuredClone(s)));r.start();r.do({type:'SetHp',actorId:'host',targetId:'hero',hp:0});r.d20(10);r.endTurn();const death=r.log.find(x=>x.body.type==='DeathSave')?.body;assert.ok(death?.type==='DeathSave');assert.equal(death.total,10+expected);const replay=replayEvents(s,r.log,r.state.rngLog);assert.deepEqual(replay.state,r.state);
});
test('healing during the dying turn prevents an end-of-turn death save',()=>{
 const s:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'table',exploration:false,autoRolls:{initiative:false}},combatants:[pc('hero',{initiativeBonus:30}),monster('foe',{initiativeBonus:10})]};const r=runner(createEncounter(s));r.start();r.do({type:'SetHp',actorId:'host',targetId:'hero',hp:0});r.do({type:'ApplyEffect',actorId:'host',targetId:'hero',effect:{kind:'heal',amount:5,allowUnconscious:true}});r.endTurn();assert.equal(r.log.some(x=>x.body.type==='DeathSave'),false);
});
