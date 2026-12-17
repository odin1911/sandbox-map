import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {visibleMarkers, drawMap, renderMap} from './render.mjs';

const [sample] = JSON.parse(await readFile(new URL('assets/example-expected.json', import.meta.url)));
const entities = sample.entities;

test('default selection keeps every marker without changing drawing data', () => {
  const before = structuredClone(entities);
  const all = visibleMarkers(entities);
  assert.equal(all.length, sample.markers.length);
  assert.deepEqual(entities, before);
  assert.equal(new Set(all.map(p => p.marker)).size, all.length);
});

test('chess switch includes both boards and parts', () => {
  const all = visibleMarkers(entities), chess = visibleMarkers(entities, ['chess']);
  assert.ok(chess.some(p => p.group === 'chess'));
  assert.ok(chess.some(p => p.group === 'part'));
  assert.deepEqual(chess, all.filter(p => ['chess','part'].includes(p.group)));
});

test('each other switch filters independently and preserves marker numbers', () => {
  const all = visibleMarkers(entities);
  for (const group of ['variant','poi','wormhole','entry']) {
    assert.deepEqual(visibleMarkers(entities,[group]), all.filter(p => p.group === group));
  }
  assert.deepEqual(visibleMarkers(entities,[]), []);
});

test('old history wormholes are separate from landmarks without missing-link labels', () => {
  const holes = visibleMarkers(entities,['wormhole']);
  assert.equal(holes.length,entities.filter(p=>p.prefab==='wormhole').length);
  assert.ok(holes.every(p=>p.group==='wormhole' && p.label==='虫洞' && !p.partnerMarker));
  assert.ok(visibleMarkers(entities,['poi']).every(p=>p.prefab!=='wormhole'));
});

test('paired wormholes show stable reciprocal destination marker numbers', () => {
  const holes = [
    {prefab:'wormhole',group:'wormhole',label:'虫洞',id:'2',target:'1',x:20,z:0},
    {prefab:'wormhole',group:'wormhole',label:'虫洞',id:'1',target:'2',x:0,z:0}
  ];
  const marked = visibleMarkers(holes,['wormhole']);
  assert.deepEqual(marked.map(p=>[p.marker,p.partnerMarker,p.label]),[
    ['W1','W2','虫洞 ↔ W2'],['W2','W1','虫洞 ↔ W1']
  ]);
  assert.deepEqual(visibleMarkers([...holes].reverse(),['wormhole']),marked);
  assert.deepEqual(visibleMarkers(holes,[]),[]);
  assert.equal(holes[0].label,'虫洞');
});

test('preview does not encode PNG; PNG rendering releases the canvas on success and failure', async () => {
  const previousDocument = globalThis.document, canvases = [];
  let encodes = 0, fail = false;
  globalThis.document = {createElement() {
    const context = {fillRect(){},fillText(){},drawImage(){},putImageData(){},
      createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)})};
    const canvas = {width:0,height:0,getContext:()=>context,toBlob(callback,type) {
      encodes++; assert.equal(type,'image/png'); callback(fail ? null : new Blob(['png'],{type}));
    }};
    canvases.push(canvas); return canvas;
  }};
  try {
    const model = {mapid:1,width:2,height:2,tiles:new Uint16Array([1,1,1,1]),entities:[]};
    const profile = {palette:{1:'#123456'}};
    const preview = drawMap(model,profile,1,[]);
    assert.equal(encodes,0); assert.ok(preview.canvas.width>1); assert.equal(preview.markers,0);
    const exported = await renderMap(model,profile,1,[]);
    assert.equal(encodes,1); assert.equal(exported.png.type,'image/png');
    assert.equal(canvases[2].width,1); assert.equal(canvases[2].height,1);
    fail = true;
    await assert.rejects(renderMap(model,profile,1,[]),/无法导出图片/);
    assert.equal(canvases[4].width,1); assert.equal(canvases[4].height,1);
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});
