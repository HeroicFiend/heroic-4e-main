// Exercise the actual renderer's rebuild/fog/FX visibility without a GPU.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
const bundled = await build({entryPoints:['packages/client/src/engine/MapEditorEngine.ts'],bundle:true,platform:'node',format:'cjs',write:false,packages:'external',logLevel:'error'});
const module = {exports:{}};
new Function('require','module','exports',bundled.outputFiles[0].text)(createRequire(import.meta.url),module,module.exports);
const engine = new module.exports.MapEditorEngine();
engine.tokenLayer = {children:[],addChild(c){this.children.push(c)},removeChild(c){this.children=this.children.filter(x=>x!==c)}};
// Stub only GPU construction, retaining the real rebuild, fog and FX gate.
engine.buildTokenContainer = async (token, dm) => ({visible:!token.hidden||dm,destroy(){}});
const hidden = {id:'secret',name:'Secret',hidden:true,size:'medium',x:1,y:1};
const shown = {...hidden,id:'shown',name:'Shown',hidden:false};
await engine.rebuildTokens([hidden,shown],false);
assert.equal(engine.tokenSeenByLos('secret'),false);
assert.equal(engine.tokenSeenByLos('shown'),true);
engine.updateFog(10,10,new Set(),new Set(),new Set(['1,1']),'lineOfSight',false);
assert.equal(engine.tokenContainers.get('secret').visible,false);
assert.equal(engine.tokenContainers.get('shown').visible,true);
engine.updateFog(10,10,new Set(),new Set(),new Set(),'manual',false);
assert.equal(engine.tokenContainers.get('secret').visible,false);
await engine.rebuildTokens([hidden,shown],true);
assert.equal(engine.tokenContainers.get('secret').visible,true);
await engine.rebuildTokens([{...hidden,hidden:false},shown],false);
assert.equal(engine.tokenContainers.get('secret').visible,true);
engine.updateFog(10,10,new Set(),new Set(),new Set(),'lineOfSight',false);
assert.equal(engine.tokenContainers.get('secret').visible,false);
console.log('PASS: hidden/revealed tokens, player/DM views, manual/LoS refreshes and FX gate');
