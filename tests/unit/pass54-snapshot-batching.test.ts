import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createCharacterSnapshotData} from '../../packages/client/src/api/characterSnapshotData';
// The equipment-details handler reads weapliment declarations out of each
// row's Property text; the VM context has to carry the same module names the
// route imports, and it carries the REAL ones.
import {classIndex,hybridIndex,parseWeaplimentProperty,weaplimentRules} from '../../packages/server/src/services/weapliment';

// Execute real route callbacks. Only services/database I/O are synthetic.
function route(path:string){
 const file=path.includes('/interpreter/')?'interpreter':'builder';
 const ast=ts.createSourceFile(file,fs.readFileSync(`packages/server/src/routes/${file}.ts`,'utf8'),ts.ScriptTarget.Latest,true);
 let handler:ts.Node|undefined;
 function visit(n:ts.Node){if(ts.isCallExpression(n)&&n.arguments[0]&&ts.isStringLiteral(n.arguments[0])&&n.arguments[0].text===path)handler=n.arguments.at(-1);ts.forEachChild(n,visit);}visit(ast);assert.ok(handler,path);
 const pool={query:async(_sql:string,params:any[])=>({rows:params.flat().map((id:string)=>({id,internal_id:id,name:id,category:'weapon',raw_rules:[],fields:{}}))})};
 const context={getPool:()=>pool,require:()=>({getPool:()=>pool}),setStaticCache:()=>{},getEntryBundles:async(ids:string[])=>ids.map(internalId=>({internalId,name:internalId,rules:[]})),getItemSetsForItems:async(ids:string[])=>({membership:Object.fromEntries(ids.map(id=>[id,'shared-set'])),sets:[{setInternalId:'shared-set',setName:'set',setTier:null,benefits:[{internalId:'benefit',name:'benefit',rules:[],pieceCount:2}]}]}),classIndex,hybridIndex,parseWeaplimentProperty,weaplimentRules};
 return vm.runInNewContext(ts.transpileModule(`(${handler!.getText(ast)})`,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,context);
}
const paths=['/api/interpreter/entry-bundles','/api/interpreter/item-sets','/api/interpreter/equipment-details','/api/builder/resolve-ids','/api/builder/entry-details'];
function transport(){const calls:Array<{path:string,body:any}>=[];const handlers=new Map(paths.map(p=>[p,route(p)]));const fetcher:typeof fetch=async(input,init)=>{const path=String(input),body=JSON.parse(String(init?.body));calls.push({path,body});let status=200,sent:any;const reply={code(n:number){status=n;return this;},send(data:any){sent=data;return this;},header(){return this;}};const value=await handlers.get(path)!({body},reply);return new Response(JSON.stringify(sent??value),{status});};return {calls,fetcher};}
const roots=(count:number)=>Array.from({length:count},(_,i)=>`ID_BATCH_${i}`);
test('actual entry-bundles route rejects21 roots without batching',async()=>{const t=transport();assert.equal((await t.fetcher(paths[0],{body:JSON.stringify({ids:roots(21)})})).status,400);});
for(const count of [20,21,41])test(`bundle ${count} roots survive real max20 route`,async()=>{const t=transport(),d=createCharacterSnapshotData({fetch:t.fetcher});try{const ids=roots(count),out=await d.loadEntryBundles(ids);assert.deepEqual(out.map(e=>e.internalId).sort(),ids.sort());assert.deepEqual(t.calls.map(c=>c.body.ids.length),count===20?[20]:count===21?[20,1]:[20,20,1]);await d.drain(async()=>{});assert.deepEqual(d.failures,[]);}finally{d.dispose();}});
for(const count of [50,51,101])test(`item sets ${count} merge membership without duplicate benefits`,async()=>{const t=transport(),d=createCharacterSnapshotData({fetch:t.fetcher});try{const out=await d.fetchItemSets(roots(count));assert.equal(Object.keys(out.membership).length,count);assert.equal(out.sets.length,1);assert.equal(out.sets[0].benefits.length,1);assert.ok(t.calls.every(c=>c.body.itemInternalIds.length<=50));}finally{d.dispose();}});
for(const [path,limit,field] of [[paths[2],30,'items'],[paths[3],200,'entries'],[paths[4],150,'entries']] as const){for(const count of [limit,limit+1,limit*2+1])test(`${path} preserves ${count} IDs at route boundary`,async()=>{const t=transport(),d=createCharacterSnapshotData({fetch:t.fetcher});try{const ids=roots(count);const response=await d.fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids})});const out=await response.json();assert.deepEqual(out[field].map((e:any)=>e.internalId??e.id).sort(),ids.sort());assert.ok(t.calls.every(c=>c.body.ids.length<=limit));}finally{d.dispose();}});}

test('missing root in later bundle chunk rejects without successful partial result',async()=>{const t=transport();let n=0;const d=createCharacterSnapshotData({fetch:async(i,o)=>++n===2?new Response(JSON.stringify({entries:[]})):t.fetcher(i,o)});try{await assert.rejects(d.loadEntryBundles(roots(41)),/Missing rule bundle root/);await d.drain(async()=>{});assert.equal(n,2);assert.ok(d.failures.length);}finally{d.dispose();}});
// pass69: the CALLER still gets the rejection and no partial result, but the
// barrier now records an equipment-details failure as a WARNING, not a failure.
// Both of this runtime's reads of that endpoint are load-time re-reads of what
// the save already carries, and treating them as fatal made deriveCharacterSnapshot
// return `unresolved` — which loadHeroSetup throws on, taking the delve seat away
// from every character holding an official item on one outage.
test('later equipment chunk failure rejects whole response and remains in the barrier',async()=>{const t=transport();let n=0;const d=createCharacterSnapshotData({fetch:async(i,o)=>++n===2?new Response('{}',{status:503}):t.fetcher(i,o)});try{await assert.rejects(d.fetch(paths[2],{body:JSON.stringify({ids:roots(61)})}),/HTTP 503/);await d.drain(async()=>{});assert.equal(n,2);assert.equal(d.failures.length,0,'an enrichment never invalidates the snapshot');assert.ok(d.warnings.length,'but it is still recorded, so nothing partial is published as clean');}finally{d.dispose();}});
test('abort during second chunk does not start third or publish late response',async()=>{const t=transport(),controller=new AbortController();let n=0,release!:(r:Response)=>void,started!:()=>void;const waiting=new Promise<void>(r=>started=r);const d=createCharacterSnapshotData({signal:controller.signal,fetch:async(i,o)=>{if(++n===2){started();return new Promise<Response>(r=>release=r);}return t.fetcher(i,o);}});try{const pending=d.loadEntryBundles(roots(41));await waiting;controller.abort();await assert.rejects(pending,/cancelled|timed out/);release(new Response(JSON.stringify({entries:roots(40).slice(20).map(internalId=>({internalId,rules:[]}))})));await Promise.resolve();assert.equal(n,2);assert.ok(d.failures.length);}finally{d.dispose();}});
test('entry detail mixed UUID and internal IDs retain every requested identity',async()=>{const t=transport(),d=createCharacterSnapshotData({fetch:t.fetcher});try{const ids=[...Array.from({length:151},(_,i)=>`00000000-0000-0000-0000-${String(i).padStart(12,'0')}`),...roots(151)];const data=await(await d.fetch(paths[4],{body:JSON.stringify({ids})})).json();assert.deepEqual(data.entries.map((e:any)=>e.id).sort(),ids.sort());assert.ok(t.calls.every(c=>c.body.ids.length<=150));}finally{d.dispose();}});

for(const conflict of [false,true])test(`item-set merge ${conflict?'rejects changed rules':'ignores benefit row and object key order'}`,async()=>{
 let n=0;const benefit=(id:string,value:string)=>({internalId:id,name:id,rules:[{tag:'statadd',attrs:{name:'Test',value}}],pieceCount:2});
 const d=createCharacterSnapshotData({fetch:async(_i,o)=>{const ids=JSON.parse(String(o?.body)).itemInternalIds;const reversed=++n>1;const a=benefit('a',reversed&&conflict?'2':'1'),b=benefit('b','3');const set=reversed?{benefits:[b,a],setTier:null,setName:'set',setInternalId:'same'}:{setInternalId:'same',setName:'set',setTier:null,benefits:[a,b]};return new Response(JSON.stringify({membership:Object.fromEntries(ids.map((id:string)=>[id,'same'])),sets:[set]}));}});
 try{if(conflict){await assert.rejects(d.fetchItemSets(roots(51)),/Inconsistent item set/);assert.ok(d.failures.length);}else{const out=await d.fetchItemSets(roots(51));assert.equal(Object.keys(out.membership).length,51);assert.equal(out.sets.length,1);assert.equal(out.sets[0].benefits.length,2);}}finally{d.dispose();}
});
