import {test} from 'node:test';
import assert from 'node:assert/strict';
import {targetPredicateFrom} from '../../src/combat/targetText.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,power,runner} from './harness.js';
import type {CreatureSize,EncounterSetup} from '../../src/combat/types.js';
for(const text of ['One bloodied creature','One bloodied ally in burst','Each bloodied enemy in the burst','You or one ally in burst; target must be bloodied','You or one ally (the target must be bloodied)'])test(`complete bloodied target: ${text}`,()=>assert.deepEqual(targetPredicateFrom(text),{kind:'target.isBloodied'}));
for(const text of ['One creature marked by you','Each enemy marked by you in burst','One creature you have marked','One or two creatures marked by you'])test(`complete marked target: ${text}`,()=>assert.deepEqual(targetPredicateFrom(text),{kind:'target.markedByMe'}));
test('bloodied quarry target requires both states',()=>assert.deepEqual(targetPredicateFrom('One bloodied creature designated as your quarry'),{kind:'and',all:[{kind:'target.isBloodied'},{kind:'target.designated',which:'quarry'}]}));
test('immobilized or prone is either condition',()=>assert.deepEqual(targetPredicateFrom('One immobilized or prone creature'),{kind:'or',any:[{kind:'target.has',condition:'immobilized'},{kind:'target.has',condition:'prone'}]}));
for(const text of ['One Large or smaller creature','One creature of size Large or smaller.'])test(`absolute category bound: ${text}`,()=>assert.deepEqual(targetPredicateFrom(text),{kind:'target.size',any:['tiny','small','medium','large']}));
for(const text of ['One undead creature that is bloodied','One bloodied creature that hit you this turn','One creature marked by your Swordmage Aegis power','One creature you can see that is not marked by you'])test(`unhandled qualifier remains a manual target restriction: ${text}`,()=>assert.equal(targetPredicateFrom(text)?.kind,'manual'));
function duel(text:string,actorSize:CreatureSize='medium',targetSize:CreatureSize='medium'){
 const p=power({id:'p',name:'Restricted',area:{kind:'ranged',range:10},attack:{kind:'ranged',vs:'ac',bonus:20},targets:{count:'one',filter:'creature',predicate:targetPredicateFrom(text)},hit:[{kind:'damage',damage:{flat:5,type:[]}}]});const s:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoRolls:{initiative:false}},combatants:[pc('hero',{initiativeBonus:30,size:actorSize,powers:[p],pos:{x:3,y:3,elev:0}}),monster('foe',{initiativeBonus:20,size:targetSize,maxHp:100,pos:{x:6,y:3,elev:0}}),pc('ally',{initiativeBonus:10,pos:{x:5,y:5,elev:0}})]};const r=runner(createEncounter(structuredClone(s)));r.start();const cmd={type:'UsePower' as const,actorId:'hero',powerId:'p',targetIds:['foe']};return {r,s,cmd};
}
test('bloodied target legality follows current HP',()=>{const {r,s,cmd}=duel('One bloodied creature');assert.equal(r.check(cmd).legal,false);r.do({type:'SetHp',actorId:'host',targetId:'foe',hp:50});assert.equal(r.check(cmd).legal,true);r.do({type:'SetHp',actorId:'host',targetId:'foe',hp:51});assert.equal(r.check(cmd).legal,false);assert.deepEqual(replayEvents(s,r.log,r.state.rngLog).state,r.state);});
for(const [actorSize,targetSize,legal] of [['tiny','small',false],['small','medium',false],['medium','small',true],['small','tiny',true]] as Array<[CreatureSize,CreatureSize,boolean]>)test(`relative category ${actorSize} vs ${targetSize}`,()=>{const {r,cmd}=duel('One creature of your size or smaller',actorSize,targetSize);assert.equal(r.check(cmd).legal,legal);});
test('grabbed by you requires this source, not another grabber',()=>{const {r,s,cmd}=duel('One creature grabbed by you');assert.equal(r.check(cmd).legal,false);r.do({type:'ApplyEffect',actorId:'host',sourceId:'ally',targetId:'foe',effect:{kind:'condition',condition:'grabbed',duration:'encounter',data:{grabRange:10}}});assert.equal(r.check(cmd).legal,false);r.do({type:'ApplyEffect',actorId:'host',sourceId:'hero',targetId:'foe',effect:{kind:'condition',condition:'grabbed',duration:'encounter',data:{grabRange:10}}});assert.equal(r.check(cmd).legal,true);assert.deepEqual(replayEvents(s,r.log,r.state.rngLog).state,r.state);});

for(const [line,name,expected] of [
 ['one creature grabbed by the mind flayer','Concordant Mind Flayer',{kind:'target.grabbedByMe'}],
 ['one creature grabbed by Boldo','Boldo',{kind:'target.grabbedByMe'}],
 ['creatures marked by the ghost in the burst','Ghost of the Hunt',{kind:'target.markedByMe'}],
 ['one creature not grabbed by the mooncalf','Elder Mooncalf',{kind:'not',p:{kind:'target.grabbedByMe'}}],
 ['one Huge or smaller creature not grabbed by the mooncalf','Mooncalf',{kind:'and',all:[{kind:'target.size',any:['tiny','small','medium','large','huge']},{kind:'not',p:{kind:'target.grabbedByMe'}}]}],
 ['one immobilized, restrained, stunned, or unconscious creature','', {kind:'or',any:['immobilized','restrained','stunned','unconscious'].map(condition=>({kind:'target.has',condition}))}],
 ['one bloodied or prone creature','',{kind:'or',any:[{kind:'target.isBloodied'},{kind:'target.has',condition:'prone'}]}],
 ['creatures with the shadow origin in the burst','',{kind:'target.creatureType',any:['shadow']}],
 ['One creature of Large size or smaller','',{kind:'target.size',any:['tiny','small','medium','large']}],
] as const)test(`complete composed target ${line}`,()=>assert.deepEqual(targetPredicateFrom(line,name),expected));
for(const [line,name] of [
 ['one creature grabbed by the mind flayer','Mooncalf'],
 ['one creature grabbed by the bear','Owlbear'],
 ['one creature grabbed by the mooncalf',''],
 ['one creature grabbed by Flame that has not been attacked with crush this turn','Flame'],
 ['one living creature grabbed by the ghoul','Ghoul'],
 ['creatures with the shadow origin that are bloodied','Shadow'],
])test(`unresolved target owner or extra qualifier stays manual: ${line}`,()=>assert.equal(targetPredicateFrom(line,name)?.kind,'manual'));
test('not grabbed by you permits another grabber but rejects this actor',()=>{const {r,s,cmd}=duel('One creature not grabbed by you');assert.equal(r.check(cmd).legal,true);r.do({type:'ApplyEffect',actorId:'host',sourceId:'ally',targetId:'foe',effect:{kind:'condition',condition:'grabbed',duration:'encounter',data:{grabRange:10}}});assert.equal(r.check(cmd).legal,true);r.do({type:'ApplyEffect',actorId:'host',sourceId:'hero',targetId:'foe',effect:{kind:'condition',condition:'grabbed',duration:'encounter',data:{grabRange:10}}});assert.equal(r.check(cmd).legal,false);assert.deepEqual(replayEvents(s,r.log,r.state.rngLog).state,r.state);});
