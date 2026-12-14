import {test} from 'node:test';
import assert from 'node:assert/strict';
import {evalPredicate,type EvalContext} from '../../src/combat/modifiers.js';
import {buildTerrain} from '../../src/combat/geometry.js';
import {createEncounter} from '../../src/combat/setup.js';
import {arena,pc,monster} from './harness.js';
import type {Side} from '../../src/combat/types.js';
// Frozen before predicate implementation/type handoff. Existing target filtering
// defines enemies by different side; neutral is not specially exempted.
// These are pure evaluator boundary tests, not encounter replay claims. Explicit
// input mutations below test live evaluation, never unrecorded command setup.
const predicate={kind:'target.isEnemy'} as const;
function context(actorSide:Side='party',targetSide:Side='enemy'):EvalContext {
 const battlefield=arena(),state=createEncounter({seed:46,battlefield,options:{mode:'delve',exploration:false},combatants:[
 pc('hero',{side:actorSide}),monster('foe',{side:targetSide})]});
 return {state,terrain:buildTerrain(battlefield),attacker:state.combatants.hero,target:state.combatants.foe,
 power:null,attackKind:null,weapon:null,charging:false,isOpportunityAttack:false,ca:false,flanking:false};
}
for(const a of ['party','enemy','neutral'] as const)for(const t of ['party','enemy','neutral'] as const)test(`enemy predicate uses existing side semantics: ${a} vs ${t}`,()=>{
 assert.equal(evalPredicate(predicate,context(a,t)).applies,a!==t);
});
test('self is never an enemy, even with contradictory side metadata',()=>{
 const ctx=context();ctx.target={...ctx.target!,id:ctx.attacker.id};
 assert.equal(evalPredicate(predicate,ctx).applies,false);
 ctx.target=ctx.attacker;assert.equal(evalPredicate(predicate,ctx).applies,false);
});
test('missing target fails closed',()=>{
 const ctx=context();ctx.target=null;assert.equal(evalPredicate(predicate,ctx).applies,false);
});
test('malformed missing actor or side context fails closed',()=>{
 const ctx=context();
 for(const malformed of [{...ctx,attacker:null},{...ctx,attacker:{...ctx.attacker,side:undefined}},
 {...ctx,target:{...ctx.target!,side:undefined}},{...ctx,target:{...ctx.target!,side:'unknown'}}]){
  assert.equal(evalPredicate(predicate,malformed as unknown as EvalContext).applies,false);
 }
});
test('target and actor side changes are evaluated afresh',()=>{
 const ctx=context();const actual=[evalPredicate(predicate,ctx).applies];
 ctx.target!.side='party';actual.push(evalPredicate(predicate,ctx).applies);
 ctx.target!.side='neutral';actual.push(evalPredicate(predicate,ctx).applies);
 ctx.attacker.side='neutral';actual.push(evalPredicate(predicate,ctx).applies);
 assert.deepEqual(actual,[true,false,true,false]);
});
