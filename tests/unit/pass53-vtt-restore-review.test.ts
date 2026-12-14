import fs from 'node:fs'; import vm from 'node:vm'; import assert from 'node:assert/strict'; import {test} from 'node:test';
import ts from 'typescript';
import { liveVitalsPatch, mergeLiveVitals, vitalsChanged, vitalsOf } from '../../packages/client/src/utils/liveVitalsMerge.ts';
// 0.8.351 (T-PINS): V-TABLE-B's strip maxima (lanes/v-table-b-1105.md: "the strip's maxima at selection … the saved numbers, else
// the old constants") — selectCharacter and applyLiveSnapshot now call these; the sandbox gets the real ones, not stubs.
import { stripMaxima, stripMaximaFromLive } from '../../packages/client/src/proving/savedVitals.ts';
// 0.8.360: selectCharacter reads the stamp's count of failed death saves that kill (rules/deathSaves) — the real one.
import { deathSavesToDieOf } from '../../packages/shared/src/rules/deathSaves.ts';
const source=fs.readFileSync('packages/client/src/pages/VttPage.vue','utf8');
const script=source.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
const ast=ts.createSourceFile('vtt.ts',script,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
const names=['selectCharacter','restoreLiveState','applyLiveSnapshot','invalidateLiveState','persistLiveState','localLiveVitals','writeLiveVitals'/* 0.8.351 V-CTABLE: the persist merges per field */];
const stateNames=['livePersistTimer','liveLoaded','liveUnsubscribe','liveGeneration','liveCharacterId','liveDisposed','characterSelectionRequest','playerPowerUsages','playerPowerAbilities','playerUsageRules','liveBaseline'/* 0.8.351 V-CTABLE */,'stripMaxFellBack'/* 0.8.351 V-TABLE-B */,'playerSpellbookPairs'/* 0.8.354: selectCharacter reads the stamp's spellbook pairs */ /* 0.8.348 B-RULES: selectCharacter stamps the save's power usages and abilities */];
const extracted=ast.statements.filter(n=>(ts.isFunctionDeclaration(n)&&names.includes(n.name?.text??''))||(ts.isVariableStatement(n)&&n.declarationList.declarations.some(d=>stateNames.includes(d.name.getText(ast))))).map(n=>n.getText(ast)).join('\n');
assert.equal(ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&['selectCharacter','restoreLiveState','applyLiveSnapshot'].includes(n.name?.text??'')).length,3);
const compiled=ts.transpileModule(extracted,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText;
const cleanup=script.match(/liveDisposed = true;\s*characterSelectionRequest \+= 1;\s*invalidateLiveState\(\);/)?.[0];
assert.ok(cleanup,'actual unmount invalidation statements');
const unmount=(x:ReturnType<typeof setup>)=>vm.runInContext(cleanup!,x.c);
const defer=()=>{let resolve:any,reject:any;const promise=new Promise((r,j)=>{resolve=r;reject=j;});return {promise,resolve,reject};};
function setup(writeGate?:ReturnType<typeof defer>){
 const reads=new Map(),loads=new Map(),subs:any[]=[],writes:any[]=[],timers:any[]=[],ref=(value:any)=>({value});
 const c:any={console,deathSavesToDieOf,resolveWeaplimentRules:async()=>({itemRules:{}}),withWeaplimentRules:(b:any)=>b,toast:{warn(){},info(){},error(){},success(){}},setTimeout:(fn:any)=>{const t={fn,cleared:false};timers.push(t);return t;},clearTimeout:(t:any)=>{t.cleared=true;},updateDoc:async(id:any,data:any)=>{writes.push({id,data});},Set,Math,localStorage:{setItem(){}},CHAR_PICK_KEY:'test',campaignId:'campaign',characterSelectionRequest:0,liveLoaded:false,liveUnsubscribe:null,cachePcStats(){},loadPowerDetails(){},currentUserId:ref('player'),isProving:ref(false),LIVE_DOC:(id:string)=>id,doc:(_db:any,id:string)=>id,getDb:()=>({}),serverTimestamp:()=>0,loadCharacter:(id:string)=>loads.get(id)?.promise??Promise.resolve({payload:{id},cachedStats:{maxHp:id==='A'?100:200,surgesPerDay:8}}),getDoc:(id:string)=>{const d=defer();reads.set(id,d);return d.promise;},setDoc:async(id:any,data:any)=>{writes.push({id,data});await writeGate?.promise;},onSnapshot:(id:any,cb:any)=>{const s={id,cb,active:true};subs.push(s);return ()=>s.active=false;}};
 for(const name of ['selectedCharId','playerBuild','combatResourceInit','mySaveBonus','charStats','playerAbilities','playerTrainedSkills','playerInitBonus','playerGrantedPowers','playerStamp','liveDocData','myOngoingDamage','myGrantedItems','myGold'])c[name]=ref(null);
 c.combatResources={};for(const name of ['currentHp','tempHp','surgesRemaining','surgesPerDay','actionPoints','deathSaves','secondWindUsed','surgeValueOverride','maxHp','deathSavesToDie'/* 0.8.360 */])c.combatResources[name]=ref(0);
 c.combatResources.activeConditions=ref([]);c.combatResources.removeCondition=()=>{};c.combatResources.addCondition=()=>{};
 c.combatResources.initialize=()=>{c.combatResources.maxHp.value=c.combatResourceInit.value.maxHp;c.combatResources.currentHp.value=c.combatResourceInit.value.maxHp;c.combatResources.surgesPerDay.value=8;};c.powerUsage={usedPowers:ref(new Set()),usesSpent:ref({}),syncFromLiveState(u:any,sp:any){c.powerUsage.usedPowers.value=new Set(Object.keys(u??{}));c.powerUsage.usesSpent.value={...(sp??{})};}};Object.assign(c,{refreshedStampFor:async()=>null/* 0.8.351 B-RULES2's stamp refresh: not under test here */,displayStampFor:async()=>null/* 0.8.351 B-RULES3: only for someone else's character (ownerUid); none here */,needsDerivedUsageRules:()=>false/* 0.8.353 V-CTABLE2's usage-rule read for pre-0.8.351 stamps: not under test here */,deriveTableUsageRules:async()=>{},loadPlayerPoisonVials:async()=>{}/* main's selectCharacter (another lane): not under test here */,stripMaxima,stripMaximaFromLive,vitalsOf,mergeLiveVitals,liveVitalsPatch,vitalsChanged,runTransaction:async(_db:any,fn:any)=>fn({get:async()=>({exists:()=>false}),update:(id:any,data:any)=>{writes.push({id,data});}})});
 c.ref=ref;/* 0.8.348: playerPowerUsages is a ref */vm.createContext(c);vm.runInContext(compiled,c);return {c,reads,loads,subs,writes,timers};
}
const snap=(hp:number)=>({exists:()=>true,data:()=>({currentHp:hp,tempHp:0,surgesUsed:0,actionPoints:1,conditions:[],powersUsed:{},updatedBy:'dm'}),metadata:{hasPendingWrites:false}});
const tick=async()=>{for(let i=0;i<5;i++)await Promise.resolve();};

// Expectations are ownership invariants, independent of the eventual repair.
test('delayed existing A cannot replace B vitals or subscribe after B completes',async()=>{
 const x=setup(),a=x.c.selectCharacter('A');await tick();const b=x.c.selectCharacter('B');await tick();x.reads.get('B').resolve(snap(22));await b;x.reads.get('A').resolve(snap(11));await a;
 assert.equal(x.c.selectedCharId.value,'B');assert.equal(x.c.combatResources.currentHp.value,22);assert.deepEqual(x.subs.filter(s=>s.active).map(s=>s.id),['B']);assert.equal(x.writes.length,0);
});
test('delayed missing A cannot initialize A with B resources',async()=>{
 const x=setup(),a=x.c.selectCharacter('A');await tick();const b=x.c.selectCharacter('B');await tick();x.reads.get('B').resolve(snap(22));await b;x.reads.get('A').resolve({exists:()=>false});await a;
 assert.equal(x.writes.length,0);assert.equal(x.c.combatResources.currentHp.value,22);assert.deepEqual(x.subs.filter(s=>s.active).map(s=>s.id),['B']);
});
test('queued unsubscribed A callback cannot modify B or live document metadata',async()=>{
 const x=setup(),a=x.c.selectCharacter('A');await tick();x.reads.get('A').resolve(snap(11));await a;const old=x.subs[0];const b=x.c.selectCharacter('B');await tick();x.reads.get('B').resolve(snap(22));await b;const before=x.c.liveDocData.value;
 assert.equal(old.active,false);old.cb(snap(7));assert.equal(x.c.combatResources.currentHp.value,22);assert.equal(x.c.liveDocData.value,before);
});
test('A to B to A rejects first A generation while latest A remains usable',async()=>{
 const x=setup(),a1=x.c.selectCharacter('A');await tick();const oldRead=x.reads.get('A');const b=x.c.selectCharacter('B');await tick();x.reads.get('B').resolve(snap(22));await b;const a2=x.c.selectCharacter('A');await tick();x.reads.get('A').resolve(snap(33));await a2;oldRead.resolve(snap(11));await a1;
 assert.equal(x.c.selectedCharId.value,'A');assert.equal(x.c.combatResources.currentHp.value,33);const active=x.subs.filter(s=>s.active);assert.equal(active.length,1);active[0].cb(snap(34));assert.equal(x.c.combatResources.currentHp.value,34);
});
test('failed B restore does not authorize older A state or subscription',async()=>{
 const x=setup(),a=x.c.selectCharacter('A');await tick();const b=x.c.selectCharacter('B');await tick();x.reads.get('B').reject(Error('controlled unavailable B'));await b;const before=x.c.combatResources.currentHp.value;x.reads.get('A').resolve(snap(11));await a;
 assert.equal(x.c.selectedCharId.value,'B');assert.equal(x.c.combatResources.currentHp.value,before);assert.equal(x.subs.filter(s=>s.active).length,0);assert.equal(x.writes.length,0);
});
test('reselecting same character does not reset spent vitals or duplicate live restore',async()=>{
 const x=setup(),a=x.c.selectCharacter('A');await tick();x.reads.get('A').resolve(snap(11));await a;const read=x.reads.get('A');await x.c.selectCharacter('A');assert.equal(x.reads.get('A'),read);assert.equal(x.c.combatResources.currentHp.value,11);assert.equal(x.subs.filter(s=>s.active).length,1);assert.equal(x.writes.length,0);
});
test('successful missing current character uses its own capacity once',async()=>{
 const x=setup(),a=x.c.selectCharacter('A');await tick();x.reads.get('A').resolve({exists:()=>false});await a;assert.equal(x.writes.length,1);assert.equal(x.writes[0].id,'A');assert.equal(x.writes[0].data.maxHp,100);assert.equal(x.writes[0].data.currentHp,100);assert.equal(x.subs.filter(s=>s.active).length,1);
});
test('existing outer character fetch generation guard retains latest selection',async()=>{
 const x=setup(),d=defer();x.loads.set('A',d);const a=x.c.selectCharacter('A'),b=x.c.selectCharacter('B');await tick();x.reads.get('B').resolve(snap(22));await b;d.resolve({payload:{id:'A'},cachedStats:{maxHp:100}});await a;assert.equal(x.c.selectedCharId.value,'B');assert.equal(x.reads.has('A'),false);assert.equal(x.c.combatResources.currentHp.value,22);
});

test('already issued A creation retains captured A capacity and cannot finish B restore',async()=>{
 const gate=defer(),x=setup(gate),a=x.c.selectCharacter('A');await tick();x.reads.get('A').resolve({exists:()=>false});await tick();assert.equal(x.writes.length,1);const b=x.c.selectCharacter('B');await tick();gate.resolve();await a;assert.equal(x.writes[0].id,'A');assert.equal(x.writes[0].data.maxHp,100);assert.equal(x.subs.length,0);x.c.persistLiveState();assert.equal(x.timers.length,0);x.reads.get('B').resolve(snap(22));await b;assert.deepEqual(x.subs.filter(s=>s.active).map(s=>s.id),['B']);
});
test('cleared queued A persist cannot write B while its restore is pending',async()=>{
 const x=setup(),a=x.c.selectCharacter('A');await tick();x.reads.get('A').resolve(snap(11));await a;x.c.persistLiveState();const timer=x.timers[0];assert.ok(timer);const b=x.c.selectCharacter('B');await tick();timer.fn();assert.equal(x.writes.length,0);x.reads.get('B').resolve(snap(22));await b;timer.fn();assert.equal(x.writes.length,0);x.c.persistLiveState();x.timers.at(-1).fn();await tick();assert.equal(x.writes.length,0,'0.8.351: nothing changed, nothing written');x.c.combatResources.currentHp.value=21;x.c.persistLiveState();x.timers.at(-1).fn();await tick();assert.equal(x.writes.length,1);assert.equal(x.writes[0].id,'B');assert.equal(x.writes[0].data.currentHp,21);
});

test('actual unmount invalidation rejects pending reads and queued subscription/persist callbacks',async()=>{
 const pending=setup(),a=pending.c.selectCharacter('A');await tick();unmount(pending);pending.reads.get('A').resolve(snap(11));await a;assert.equal(pending.c.combatResources.currentHp.value,100);assert.equal(pending.subs.length,0);assert.equal(pending.writes.length,0);
 const live=setup(),b=live.c.selectCharacter('B');await tick();live.reads.get('B').resolve(snap(22));await b;live.c.persistLiveState();const old=live.subs[0],timer=live.timers[0];unmount(live);assert.equal(old.active,false);old.cb(snap(7));timer.fn();assert.equal(live.c.combatResources.currentHp.value,22);assert.equal(live.writes.length,0);assert.equal(live.c.liveDocData.value,null);
});
