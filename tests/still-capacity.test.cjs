const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');

function scanner() {
  // Stand in for the model only. A full view yields eight people, and a
  // closer view returns five more, all larger than the original eight.
  const sdk = `export const FaceLandmarker = { createFromOptions(_, {numFaces}) {
    return {detect: source => source.read(numFaces), detectForVideo: source => source.read(numFaces)};
  }};`;
  const window = {ClownAssets:{url:()=>'data:text/javascript,'+encodeURIComponent(sdk)}};
  const calls = [];
  function view(full) {
    return {width:1000,height:1000,getContext:()=>({drawImage(){}}),read(limit) {
      calls.push({full,limit});
      const faceLandmarks=Array.from({length:full ? limit : 5}, (_,i)=>{
        const center = {x: .07+i*(full ? .11 : .18), y:full ? .8 : .2,z:0};
        const mesh=Array(478).fill(center);
        const radius = full ? .005 + i*.001 : .035;
        for (const j of [33,133,159,145]) mesh[j]={...center,x:center.x-radius};
        for (const j of [263,362,386,374]) mesh[j]={...center,x:center.x+radius};
        return mesh;
      });
      return {faceLandmarks,faceBlendshapes:[],facialTransformationMatrixes:[]};
    }};
  }
  const document = {createElement:()=>view(false)};
  const load = new Function('window','document','fetch',readFileSync(join(__dirname,'..','mesh.js'),'utf8'));
  load(window,document,async()=>({ok:true,arrayBuffer:()=>new ArrayBuffer(0)}));
  return {mesh:window.ClownMesh,source:view(true),calls};
}

test('crowd scans preserve both earlier batches when increasing the still limit',async()=>{
  const {mesh,source,calls} = scanner();
  const before = await mesh.detect(source,'IMAGE',0,undefined,8);
  assert.equal(before.length,8);
  assert.equal(calls.length,1);
  const previous = await mesh.detect(source,'IMAGE',0,undefined,12);
  assert.deepEqual(previous.slice(0,8),before);
  assert.equal(previous.length,12);
  const after = await mesh.detect(source);
  assert.deepEqual(after.slice(0,12),previous);
  assert.equal(mesh.stillFaceLimit,24);
  assert.ok(after.length>12 && after.length<=mesh.stillFaceLimit);
  const group = await mesh.detect(source,'GROUP',0,undefined,mesh.stillFaceLimit);
  assert.ok(group.length>12 && group.length<=mesh.stillFaceLimit);
  assert.ok(calls.every(call=>call.limit===8));
});

test('animation and camera scans keep the eight-face model and skip extra tiles',async()=>{
  const {mesh,source,calls} = scanner();
  for (const mode of ['FRAME','VIDEO','GROUP']) {
    assert.equal((await mesh.detect(source,mode)).length,8);
  }
  assert.equal((await mesh.animationDetect(source)).length,8);
  assert.equal(calls.length,4);
  assert.ok(calls.every(call=>call.full && call.limit===8));
});
