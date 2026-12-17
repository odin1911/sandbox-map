import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {parseWarnings,sourceLabel,renderRecordMap} from './results.mjs';
import {drawMap} from './render.mjs';

test('partial map diagnostics are visible without guessing a missing-map count', () => {
  assert.equal(parseWarnings({'非协议或不完整TCP流尾部':30,'成功进房响应':5}),'');
  assert.match(parseWarnings({'沙盒缺少完整实体响应':1}),/1 次沙盒进房.*可能/);
  assert.match(parseWarnings({'进房响应未包含tiles':2}),/过渡场景或数据不完整/);
  assert.match(parseWarnings({'地图会话缺握手或协议校验失败':1}),/候选地图会话/);
  assert.equal(sourceLabel('sample'),'内置示例');
  assert.equal(sourceLabel('capture'),'我的抓包');
  assert.match(sourceLabel(undefined),/未记录/);
});

test('dense-map failure preserves drawing data and does not prevent another map or a reduced retry', async () => {
  const previous = globalThis.document;
  globalThis.document = {createElement:()=>({width:0,height:0,getContext:()=>({fillRect(){},fillText(){},drawImage(){},putImageData(){},createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)})}),toBlob:cb=>cb(new Blob(['png']))})};
  try {
    const profile={palette:{1:'#123456'}}, good={mapid:1,width:2,height:2,tiles:new Uint16Array(4).fill(1),entities:[]};
    const dense={...good,mapid:2,entities:Array.from({length:201},()=>({prefab:'stagehand',group:'poi',label:'舞台之手',x:0,z:0}))};
    const results=[];
    for (const [i,map] of [dense,good].entries()) results.push(await renderRecordMap(map,profile,i+1));
    assert.match(results[0].render_error,/超过 200/); assert.equal(results[0].png,undefined);
    assert.equal(results[0].drawing.entities.length,201); assert.ok(results[1].png instanceof Blob);
    const restored=structuredClone(results[0]);
    assert.ok(restored.drawing.tiles instanceof Uint16Array);
    const retry=drawMap(restored.drawing,profile,1,['chess']); assert.equal(retry.markers,0);
  } finally { if (previous===undefined) delete globalThis.document; else globalThis.document=previous; }
});

const html=await readFile(new URL('index.html',import.meta.url),'utf8');
const script=html.match(/<script>\s*([\s\S]*?)<\/script>/)[1].replace(/import\('\.\/app\.js\?[^']+'\)/,'loadApp()');
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function boot(loadApp) {
  const nodes={'#status':{textContent:''},'#retry':{hidden:true},'#log':{textContent:''}};
  let timer,reloaded=false,cleared=false;
  vm.runInNewContext(script,{document:{querySelector:id=>nodes[id]},loadApp,location:{reload:()=>{reloaded=true;}},setTimeout:fn=>{timer=fn;return 1;},clearTimeout:()=>{cleared=true;}});
  return {nodes,timeout:()=>timer(),state:()=>({reloaded,cleared})};
}
test('entry loader exposes retry even when app or its imports fail to load',async()=>{
  const b=boot(()=>Promise.reject(new Error('module 404'))); await flush();
  assert.match(b.nodes['#status'].textContent,/加载失败/); assert.equal(b.nodes['#retry'].hidden,false);
  assert.match(b.nodes['#log'].textContent,/module 404/); b.nodes['#retry'].onclick(); assert.equal(b.state().reloaded,true); assert.equal(b.state().cleared,true);
});
test('entry timeout exposes retry and late successful initialization clears it',async()=>{
  let ready; const b=boot(()=>new Promise(resolve=>{ready=resolve;})); b.timeout();
  assert.match(b.nodes['#status'].textContent,/15 秒/); assert.equal(b.nodes['#retry'].hidden,false);
  ready({initialize:async()=>{b.nodes['#status'].textContent='准备完成';}}); await flush();
  assert.equal(b.nodes['#retry'].hidden,true); assert.equal(b.state().cleared,true); assert.equal(b.nodes['#status'].textContent,'准备完成');
});
test('configuration or font initialization failures also expose retry',async()=>{
  const b=boot(()=>Promise.resolve({initialize:async()=>{throw new Error('font timeout');}})); await flush();
  assert.equal(b.nodes['#retry'].hidden,false); assert.match(b.nodes['#log'].textContent,/font timeout/);
});
