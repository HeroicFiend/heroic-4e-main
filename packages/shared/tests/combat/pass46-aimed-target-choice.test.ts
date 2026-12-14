/**
 * Pass46 Aimed target-choice source regression contract.
 * Source: frozen local Aimed Shot + Shield cards; no engine/type edits.
 * Promoted into the combat suite after the focused source contract passed.
 * Synthetic level5 Dex18 archer; attack = half-level + Dex mod + card proficiency.
 * Controller choice is a consumer requirement for the source's ranged basic attack,
 * not a claim that the source card specifies UI or timeout policy.
 * Timeout uses existing ResolveDecision(default) and deterministic nearest/id policy.
 */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {compilePcPower} from '../../src/combat/compilePcPower.js';
import {weaponPropertiesFrom} from '../../src/combat/compileItemPower.js';
import {createEncounter} from '../../src/combat/setup.js';
import {monsterSetupFrom} from '../../src/combat/compileMonster.js';
import {parseCompendiumMonster} from '../../../client/src/utils/compendiumMonster.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,runner,mba,rba} from './harness.js';
import type {Command,Decision,EncounterSetup,WeaponInfo} from '../../src/combat/types.js';

const read=(p:string)=>JSON.parse(readFileSync(new URL(p,import.meta.url),'utf8'));
const aimedRow=read('./fixtures/pass44-aimed-shot.json').source;
const shieldRow=read('./fixtures/pass44-aimed-shot-review.json').sources.find((r:any)=>r.id==='ID_FMP_POWER_1235');
const weaponRow=read('./fixtures/pass45-consumer-contract.json').sources.find((r:any)=>r.name==='Longbow'&&r.id.startsWith('ID_FMP_WEAPON_'));
const source=aimedRow.source, shieldSource=shieldRow.source, wf=weaponRow.fields;
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const H='pass46-hero', N='pass46-near', F='pass46-other', G='pass46-guard';
const level=5,abilities={str:10,con:14,dex:18,int:14,wis:12,cha:10};
const attackBonus=Math.floor(level/2)+Math.floor((abilities.dex-10)/2)+Number(wf['Proficiency Bonus']);
const damageExpr=wf.Damage+'+'+Math.floor((abilities.dex-10)/2);
const weapon:WeaponInfo={name:'Longbow',dieExpr:wf.Damage,groups:wf.Group.split(',').map((s:string)=>s.trim().toLowerCase()),...weaponPropertiesFrom(wf)};
function compile(s:any,id:string){return compilePcPower({id,name:s.name,level:s.level??1,usage:s.powerUsage,actionType:s.actionType,attackType:s.attackType,
 keywords:s.keywords,className:s.className,target:s.fields.Target??null,attackLine:s.fields.Attack??null,hitLine:s.fields.Hit??null,
 missLine:s.fields.Miss??null,effectLine:s.fields.Effect??null,triggerLine:s.fields.Trigger??null,computedAttackBonus:null,computedDamageExpression:null,targetDefense:null},
 {level,abilities,weaponDieExpr:weapon.dieExpr});}
type Options={shield?:boolean;oa?:boolean;single?:boolean;automatic?:boolean;npc?:boolean};
function scenario(o:Options={}){
 const aimed=compile(source,'pass46-aimed').def,shield=compile(shieldSource,'pass46-shield').def;
 const basic=rba(attackBonus,damageExpr,{id:'pass46-rba',area:{kind:'ranged',range:weapon.ranged!.normal,long:weapon.ranged!.long,weapon:true}});
 // Guard is a deliberately synthetic ordinary MBA: +6, flat7. It controls
 // interruption ordering, not the hero's imported attack or damage math.
 const guard=mba(6,'7',{id:'pass46-guard-mba'});
 const enemy=(id:string,x:number,y:number)=>pc(id,{side:'enemy',controller:('player:'+id) as `player:${string}`,initiativeBonus:-20,pos:{x,y,elev:0},maxHp:100,
 defenses:{ac:16,fort:16,ref:16,will:16},powers:o.shield&&id===F?[shield]:[]});
 const setup:EncounterSetup={seed:42,battlefield:arena(14,14,{cover:['8,4','7,2']}),options:{mode:'delve',exploration:false,autoRolls:{initiative:false},autoPlayerReactions:o.automatic??false},combatants:[
 pc(H,{controller:o.npc?'brain':'player:archer',initiativeBonus:30,pos:{x:2,y:2,elev:0},level,abilities,weapon,maxHp:100,actionPoints:1,
 defenses:{ac:14,fort:14,ref:14,will:14},powers:[aimed,basic]}),
 ...(o.single?[]:[enemy(N,7,2)]),enemy(F,8,4),
 ...(o.oa?[monster(G,{controller:'player:guard',initiativeBonus:-20,pos:{x:3,y:2,elev:0},maxHp:100,powers:[guard]})]:[])]};
 const r=runner(createEncounter(structuredClone(setup)));r.start();return {setup,r,aimed,basic,shield};
}
type Scenario=ReturnType<typeof scenario>;
function use(s:Scenario){return s.r.do({type:'UsePower',actorId:H,powerId:s.aimed.id});}
function choice(s:Scenario){const d=s.r.state.pendingDecisions.find(d=>d.kind==='chooseTarget'&&d.forId===H);assert.ok(d?.kind==='chooseTarget','source RBA must wait for the player to choose among legal enemies');return d;}
function attacks(s:Scenario){return s.r.log.map(e=>e.body).filter(e=>e.type==='AttackResolved');}
function heroAttacks(s:Scenario){return attacks(s).filter(e=>e.attackerId===H);}
function pick(s:Scenario,d:Extract<Decision,{kind:'chooseTarget'}>,id=F){s.r.do({type:'ChooseTarget',actorId:H,decisionId:d.id,targetId:id});}
function replay(s:Scenario){const rep=replayEvents(s.setup,s.r.log,s.r.state.rngLog);assert.deepEqual(rep.state,s.r.state);assert.equal(rep.rolls.used,rep.rolls.recorded);
 const commands=s.r.log.map(e=>e.body).filter(e=>e.type==='CommandExecuted'||e.type==='CommandRejected');
 assert.deepEqual(rep.rejected,commands.flatMap((e,index)=>e.type==='CommandRejected'?[{index,command:e.command,reasons:e.reasons}]:[]));}
function finished(s:Scenario){assert.equal(s.r.state.suspended,null);assert.equal(s.r.state.pendingDecisions.length,0);assert.equal(heroAttacks(s).length,1);assert.equal(s.r.at(H).actions.standard,0);}
function resumeBoth(s:Scenario,command:Command,d20s:number[]=[],damageDice:number[]=[]){
 const restored=runner(JSON.parse(JSON.stringify(s.r.state)));
 s.r.d20(...d20s);restored.d20(...d20s);s.r.die(10,...damageDice);restored.die(10,...damageDice);
 s.r.do(command);restored.do(command);assert.deepEqual(restored.state,s.r.state,'serialized continuation must match state/RNG');
}

test('pass46 oracle: frozen Aimed/Shield sources and actual card-based basic math',()=>{
 assert.equal(aimedRow.sourceHash,'0be34e0c8429caba7aa2ed6b8bf79eed6b56d6fbadd2534d734f4f1f27f0b06a');
 assert.equal(hash(source),aimedRow.sourceHash);assert.equal(hash(shieldSource),shieldRow.sourceHash);
 assert.match(source.fields.Effect,/make a ranged basic attack with a weapon/i);assert.match(source.fields.Effect,/for this attack/i);
 assert.match(shieldSource.fields.Effect,/\+4/);assert.equal(wf.Group,'Bow');assert.equal(wf['Proficiency Bonus'],'2');assert.equal(wf.Damage,'1d10');
 assert.equal(compile(source,'oracle').notAutomated.length,0);assert.equal(attackBonus,8);assert.equal(damageExpr,'1d10+4');
});

test('pass46 choose OTHER enemy, not nearest; attack once, keep relief scoped; full replay',()=>{
 const s=scenario();use(s);const d=choice(s);assert.ok(d.candidates.includes(N));assert.ok(d.candidates.includes(F));
 s.r.d20(12).die(10,3);pick(s,d,F);finished(s);
 const a=heroAttacks(s)[0];assert.equal(a.targetId,F);assert.equal(a.total,12+attackBonus);assert.equal(s.r.at(F).hp,93);assert.equal(s.r.at(N).hp,100);
 assert.equal(s.r.tryDo({type:'UsePower',actorId:H,powerId:s.aimed.id}).legality.legal,false,'wrapper action paid exactly once');
 s.r.do({type:'SpendActionPoint',actorId:H});s.r.d20(1);s.r.do({type:'Attack',actorId:H,powerId:s.basic.id,targetIds:[F]});
 assert.equal(heroAttacks(s).at(-1)!.total,1+attackBonus-2,'ordinary attack retains partial cover');replay(s);
});

test('pass46 before target choice: paid standard once, no attack/damage/OA RNG, no at-will expenditure',()=>{
 const s=scenario({oa:true});const before={rng:structuredClone(s.r.state.rngLog),standard:s.r.at(H).actions.standard,hp:s.r.at(H).hp};use(s);choice(s);
 assert.equal(s.r.at(H).actions.standard,before.standard-1);assert.equal(s.r.at(H).powers.find(p=>p.def.id===s.aimed.id)!.expended,false);
 assert.deepEqual(s.r.state.rngLog,before.rng);assert.equal(attacks(s).length,0);assert.equal(s.r.at(H).hp,before.hp);assert.equal(s.r.at(F).hp,100);
 assert.equal(s.r.state.pendingDecisions.filter(d=>d.kind==='opportunityAttack').length,0,'choose target before provocation');
 replay(s); // Pending-choice state itself must replay, not only a completed attack.
});

test('pass46 choice ownership and noncandidate reject without consuming decision or RNG',()=>{
 const s=scenario();use(s);const d=choice(s),rng=structuredClone(s.r.state.rngLog),actions=structuredClone(s.r.at(H).actions);
 for(const command of [{type:'ChooseTarget',actorId:N,decisionId:d.id,targetId:F},{type:'ChooseTarget',actorId:H,decisionId:d.id,targetId:'pass46-not-a-candidate'}] as Command[]){
  assert.equal(s.r.tryDo(command).legality.legal,false);assert.equal(choice(s).id,d.id);assert.deepEqual(s.r.state.rngLog,rng);assert.deepEqual(s.r.at(H).actions,actions);
 }
 s.r.d20(12).die(10,3);pick(s,d);finished(s);replay(s);
});

test('pass46 serialized target choice followed by serialized Shield interrupt preserves parent',()=>{
 const s=scenario({shield:true});use(s);const d=choice(s);
 resumeBoth(s,{type:'ChooseTarget',actorId:H,decisionId:d.id,targetId:F},[8],[3]);
 const hit=s.r.state.pendingDecisions.find(d=>d.kind==='attackHit'&&d.forId===F);assert.ok(hit?.kind==='attackHit');
 assert.equal(hit.total,16);assert.equal(s.r.at(F).hp,100);assert.equal(s.r.at(N).hp,100);
 resumeBoth(s,{type:'Interrupt',actorId:F,decisionId:hit.id,powerId:s.shield.id});finished(s);
 assert.equal(heroAttacks(s)[0].outcome,'miss');assert.equal(heroAttacks(s)[0].defenseValue,20);assert.equal(s.r.at(F).hp,100);replay(s);
});

for(const take of [false,true])test(`pass46 target choice -> serialized OA ${take?'take':'decline'} -> Shield -> one parent completion`,()=>{
 const s=scenario({shield:true,oa:true});use(s);const d=choice(s);
 resumeBoth(s,{type:'ChooseTarget',actorId:H,decisionId:d.id,targetId:F});
 const oa=s.r.state.pendingDecisions.find(d=>d.kind==='opportunityAttack'&&d.forId===G);assert.ok(oa?.kind==='opportunityAttack');assert.equal(attacks(s).length,0);
 resumeBoth(s,{type:take?'TakeOA':'DeclineOA',actorId:G,decisionId:oa.id},take?[10,8]:[8],[3]);
 const hit=s.r.state.pendingDecisions.find(d=>d.kind==='attackHit'&&d.forId===F);assert.ok(hit?.kind==='attackHit');assert.equal(hit.total,16);
 assert.equal(s.r.at(H).hp,take?93:100);assert.equal(s.r.at(F).hp,100);
 resumeBoth(s,{type:'Interrupt',actorId:F,decisionId:hit.id,powerId:s.shield.id});finished(s);
 assert.deepEqual(attacks(s).map(a=>a.attackerId),take?[G,H]:[H]);assert.equal(heroAttacks(s)[0].targetId,F);assert.equal(heroAttacks(s)[0].outcome,'miss');replay(s);
});

test('pass46 stale removed target rejects without silently substituting nearest; valid choice still works',()=>{
 const s=scenario();use(s);const d=choice(s);assert.equal(s.r.tryDo({type:'RemoveCombatant',actorId:'host',combatantId:F}).legality.legal,false,'public mutation blocked while paused');replay(s);
 // Explicit restored-state robustness fixture, not a legal mid-choice command.
 s.r.state=JSON.parse(JSON.stringify(s.r.state));s.r.state.combatants[F].status.removed=true;
 const rng=structuredClone(s.r.state.rngLog);assert.equal(s.r.tryDo({type:'ChooseTarget',actorId:H,decisionId:d.id,targetId:F}).legality.legal,false);
 assert.equal(choice(s).id,d.id);assert.deepEqual(s.r.state.rngLog,rng);assert.equal(heroAttacks(s).length,0);
 resumeBoth(s,{type:'ChooseTarget',actorId:H,decisionId:d.id,targetId:N},[12],[3]);finished(s);assert.equal(heroAttacks(s)[0].targetId,N);
});

test('pass46 existing timeout command chooses deterministic legal default and resumes once',()=>{
 const s=scenario();use(s);const d=choice(s);resumeBoth(s,{type:'ResolveDecision',actorId:'host',decisionId:d.id,choice:'default'},[12],[3]);
 finished(s);assert.equal(heroAttacks(s)[0].targetId,N);assert.equal(s.r.at(F).hp,100);replay(s);
});

test('pass46 timeout after nearest candidate removed revalidates remaining legal target',()=>{
 const s=scenario();use(s);const d=choice(s);assert.equal(s.r.tryDo({type:'RemoveCombatant',actorId:'host',combatantId:N}).legality.legal,false);replay(s);
 s.r.state=JSON.parse(JSON.stringify(s.r.state));s.r.state.combatants[N].status.removed=true;
 resumeBoth(s,{type:'ResolveDecision',actorId:'host',decisionId:d.id,choice:'default'},[12],[3]);finished(s);assert.equal(heroAttacks(s)[0].targetId,F);
});

for(const mode of ['single','automatic','npc'] as const)test(`pass46 existing ${mode} target behavior remains immediate and replays`,()=>{
 const s=scenario({single:mode==='single',automatic:mode==='automatic',npc:mode==='npc'});s.r.d20(12).die(10,3);use(s);
 assert.equal(s.r.state.pendingDecisions.filter(d=>d.kind==='chooseTarget').length,0);finished(s);assert.equal(heroAttacks(s)[0].targetId,mode==='single'?F:N);replay(s);
});

// Review regressions: terminal scheduling is enabled only by a saved attack
// continuation, not by every generic ChooseTarget or ResolveDecision command.
for(const timeout of [false,true])for(const shielded of [false,true])test(`pass46 ${timeout?'default':'explicit'} saved choice lethal Boneshard ${shielded?'with Shield reload':'burst'} completes`,()=>{
 const s=scenario();const row=read('./fixtures/pass44-death-boneshard.json');
 assert.equal(row.sourceHash,'c334914a673a661b78f6046cabf0b47ab2f2cb057da521d944af94122a75f327');assert.equal(hash(row.source),row.sourceHash);
 const bones=monsterSetupFrom(parseCompendiumMonster(row.source)!,{id:F,pos:{x:5,y:3,elev:0}});bones.hp=7; // Explicit initially wounded creature, original maxHP/rules intact.
 bones.initiativeBonus=-20;s.setup.combatants=s.setup.combatants.filter(c=>c.id!==F);s.setup.combatants.push(bones);
 // Shield is an immediate interrupt: use a separate ally off its turn, not
 // the archer whose own turn is executing the wrapper.
 if(shielded)s.setup.combatants.push(pc('pass46-shield-ally',{controller:'player:shield',initiativeBonus:-30,pos:{x:3,y:3,elev:0},maxHp:100,defenses:{ac:14,fort:14,ref:14,will:14},powers:[s.shield]}));
 s.r=runner(createEncounter(structuredClone(s.setup)));s.r.start();use(s);const d=choice(s);
 const cmd:Command=timeout?{type:'ResolveDecision',actorId:'host',decisionId:d.id,choice:'default'}:{type:'ChooseTarget',actorId:H,decisionId:d.id,targetId:F};
 const restored=runner(JSON.parse(JSON.stringify(s.r.state)));
 for(const r of [s.r,restored]){r.d20(15,8,8,8,8).die(10,3).die(6,2,2,2,2,2,2,2,2);r.do(cmd);}
 assert.deepEqual(restored.state,s.r.state);assert.equal(s.r.at(F).status.dead,true);
 if(shielded){const hit=s.r.state.pendingDecisions.find(d=>d.kind==='attackHit'&&d.forId==='pass46-shield-ally');assert.ok(hit?.kind==='attackHit','supported death burst reaches Shield window');
  const again=runner(JSON.parse(JSON.stringify(s.r.state)));again.d20(8,8,8).die(6,2,2,2,2,2,2);
  const interrupt:Command={type:'Interrupt',actorId:'pass46-shield-ally',decisionId:hit.id,powerId:s.shield.id};s.r.do(interrupt);again.do(interrupt);assert.deepEqual(again.state,s.r.state);
 }
 assert.ok(s.r.log.some(e=>e.body.type==='TriggerFired'&&e.body.label==='Boneshard Burst'&&e.body.when==='drops'));
 assert.ok(attacks(s).some(a=>a.attackerId===F),'supported death attack actually executes');
 assert.equal(s.r.state.suspended,null);assert.equal(s.r.state.pendingDecisions.length,0);assert.equal(heroAttacks(s).length,1);replay(s);
});

test('pass46 missing owner record in saved choice rejects both answers without discarding parent',()=>{
 const s=scenario();use(s);const d=choice(s);
 s.r.state=JSON.parse(JSON.stringify(s.r.state));delete s.r.state.combatants[H]; // Corrupt/imported save, impossible via RemoveCombatant.
 const parent=structuredClone(s.r.state.suspended),rng=structuredClone(s.r.state.rngLog);
 for(const cmd of [{type:'ChooseTarget',actorId:H,decisionId:d.id,targetId:F},{type:'ResolveDecision',actorId:'host',decisionId:d.id,choice:'default'}] as Command[]){
  assert.equal(s.r.tryDo(cmd).legality.legal,false,'invalid owner record rejected before continuation mutation');
  assert.deepEqual(s.r.state.suspended,parent);assert.ok(s.r.state.pendingDecisions.some(x=>x.id===d.id));assert.deepEqual(s.r.state.rngLog,rng);
 }
});

test('pass46 removed but present owner ends paid choice without attacking on timeout',()=>{
 const s=scenario();use(s);const d=choice(s);s.r.state=JSON.parse(JSON.stringify(s.r.state));s.r.state.combatants[H].status.removed=true;
 resumeBoth(s,{type:'ResolveDecision',actorId:'host',decisionId:d.id,choice:'default'});
 assert.equal(heroAttacks(s).length,0);assert.equal(s.r.state.suspended,null);assert.equal(s.r.state.pendingDecisions.length,0);assert.equal(s.r.at(H).actions.standard,0);
});
