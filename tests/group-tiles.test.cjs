const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {runInNewContext} = require('node:vm');
const {test} = require('node:test');
const assert = require('node:assert/strict');

const code = readFileSync(join(__dirname,'..','group-recovery.js'),'utf8');
const face=(x,y)=>({mesh:[{}],anchors:{
  leftEye:{x:x-9,y},rightEye:{x:x+9,y},nose:{x,y:y+9},mouth:{x,y:y+18}
}});
function hit(x,y) {
  const {leftEye,rightEye,nose,mouth}=face(x,y).anchors;
  return {confidence:.84,box:{x:x-19,y:y-14,width:38,height:48},
    eyes:[leftEye,rightEye],nose,mouthCorners:[{x:x-7,y:mouth.y},{x:x+7,y:mouth.y}]};
}

function fixture(tiles,measure) {
  let left,top;
  const probes=[],views=[];
  const canvas={width:1000,height:800};
  const detector={async detect(source,signal,options) {
    if (source===canvas) return [];
    probes.push([left,top,options.groupTile]);
    return tiles(left,top);
  }};
  const window={
    ClownMesh:{
      sameFace:(a,b)=>Math.hypot(a.anchors.nose.x-b.anchors.nose.x,a.anchors.nose.y-b.anchors.nose.y)<12,
      async detectInBox(source,box,signal,mirror) {
        views.push({box,mirror});
        return measure(box,mirror);
      }
    },
    ClownPhoto:{profileFromMesh:f=>f}
  };
  const ctx={clearRect(){},drawImage(source,x,y){left=-x;top=-y;}};
  runInNewContext(code,{window,AbortController,setTimeout,clearTimeout,
    document:{createElement:()=>({getContext:()=>ctx})}});
  const options={loadYuNet:async()=>detector};
  const recover=(faces,overrides)=>window.ClownGroupRecovery.recover(canvas,faces,{...options,...overrides});
  const empty=()=>window.ClownGroupRecovery.recoverEmpty(canvas,options);
  return {probes,views,recover,empty};
}

test('tile coordinates return to the source image and repeated people merge',async()=>{
  const candidate=face(510,350);
  const {recover,probes,views}=fixture((x,y)=>[hit(510-x,350-y)],()=>[candidate]);
  const added=await recover([face(120,120)]);
  assert.deepEqual(probes,[[0,0,true],[440,0,true],[0,240,true],[440,240,true]]);
  assert.equal(views.length,1);
  assert.equal(added.length,1);
  assert.equal(added[0].anchors,candidate.anchors);
});

test('a tile alone cannot add paint when the landmarks disagree',async()=>{
  const {recover,views}=fixture(()=>[hit(70,100)],box=>{
    const f=face(box.x+19,box.y+14);
    f.anchors.mouth.y+=14;
    return [f];
  });
  assert.equal((await recover([face(850,500)])).length,0);
  assert.ok(views.length>0 && views.length<=36);
});

test('an empty photo requires at least two distinct confirmed faces',async()=>{
  const near=face(90,120),far=face(840,120);
  let both=false, strong=false;
  const {empty}=fixture((x,y)=>y ? [] : [x ? hit(400,120) : {...hit(90,120),confidence:strong ? .91 : .84}],
    (box,mirror)=>box.x<400 ? [near] : both && mirror && box.width>60 ? [far] : []);
  assert.equal((await empty()).length,0);
  both=true;
  assert.equal((await empty()).length,0);
  strong=true;
  const group=await empty();
  assert.equal(group.length,2);
  assert.equal(group[1].anchors,far.anchors);
});

test('recovery obeys the shared still-photo cap and cancels replacement uploads',async()=>{
  const {recover,probes}=fixture(()=>[hit(90,120)],()=>[face(90,120)]);
  const faces=[face(280,120)];
  assert.equal((await recover(faces,{maxFaces:1})).length,0);
  assert.equal(probes.length,0);
  const controller=new AbortController();
  controller.abort();
  await assert.rejects(recover(faces,{signal:controller.signal}),{name:'AbortError'});
  assert.equal(probes.length,0);
});

test('a turned head cannot be rediscovered just because the eyes project close together',async()=>{
  const existing=face(98,118), alternate=face(116,120);
  existing.anchors.leftEye.x=96;
  existing.anchors.rightEye.x=100;
  existing.anchors.mouth.y=153;
  const {recover}=fixture((x,y)=>x || y ? [] : [hit(116,120)],()=>[alternate]);
  assert.equal((await recover([existing])).length,0);
});

test('a convincing mouth with neither eye supported is rejected before painting',async()=>{
  // Both offsets are within the total proposal error budget. Neither eye
  // survives the independent feature test, even with an exact mouth match.
  const f=face(90,120);
  f.anchors.leftEye.y+=9;
  f.anchors.rightEye.y+=9;
  const {recover}=fixture((x,y)=>x||y?[]:[hit(90,120)],()=>[f]);
  assert.equal((await recover([face(600,500)])).length,0);
});

test('an uncertain mouth can stay hidden without dropping the face',async()=>{
  const f=face(90,120);
  f.anchors.mouth.y+=9;
  let confidence=.84;
  const {recover}=fixture((x,y)=>x||y?[]:[{...hit(90,120),confidence}],()=>[f]);
  assert.equal((await recover([face(600,500)])).length,0);
  confidence=.94;
  const [result]=await recover([face(600,500)]);
  assert.equal(result.mouthOpacity,0);
  assert.equal(result.featureConfidence.leftEye,1);
  assert.equal(result.featureConfidence.rightEye,1);
  assert.equal(result.featureConfidence.nose,1);
});

function secondLook({drift=false,profile=false,repeated=false,confirm=true}={}) {
  const source={width:840,height:600}, target=face(570,300), tileCache=new WeakMap();
  const whole={...hit(570,300),confidence:.89};
  const calls=[];
  const window={
    ClownMesh:{
      sameFace:(a,b)=>Math.abs(a.anchors.nose.x-b.anchors.nose.x)<12,
      async detectInBox(src,box,signal,mirror) {
        assert.equal(src,source);
        calls.push(mirror);
        if(drift && calls.length>1) return [face(630,300)];
        return [target];
      }
    },
    ClownPhoto:{profileFromMesh:face=>profile ? {...face,profile:true,rightEyeOpacity:0}:face}
  };
  const document={createElement:()=>({getContext:()=>({drawImage(){}})})};
  runInNewContext(code,{window,document,AbortController,setTimeout,clearTimeout});
  const detector={async detect(input) {
    if(input===source) return [whole];
    // Recreate the measurement in the projected, wider 320px crop.
    if(!confirm) return [];
    const project=p=>({x:160+(p.x-570)*320/168,y:160+(p.y-310)*320/168});
    return [{...whole,eyes:whole.eyes.map(project),nose:project(whole.nose),
      mouthCorners:whole.mouthCorners.map(project)}];
  }};
  if(repeated) tileCache.set(source,[{...target,box:whole.box,confidence:.83}]);
  return {calls,run:(faces=[],options={})=>window.ClownGroupRecovery.review(source,faces,
    {maxFaces:24,loadYuNet:async()=>detector,tileCache,...options})};
}

test('a missed neighbor needs a stable second mesh and a wider view',async()=>{
  const existing=face(100,100);
  const pass=secondLook();
  assert.equal((await pass.run([existing])).length,1);
  assert.deepEqual(pass.calls,[false,true]);
  assert.equal((await secondLook({drift:true}).run([existing])).length,0);
  assert.equal((await secondLook({confirm:false}).run([existing])).length,0);
  assert.equal((await secondLook().run([face(570,300)])).length,0);
});

test('an isolated profile keeps its visible eye while unsupported lips stay hidden',async()=>{
  const [found]=await secondLook({profile:true}).run();
  assert.equal(found.featureConfidence.leftEye,1);
  assert.equal(found.rightEyeOpacity,0);
  assert.equal(found.mouthOpacity,0);
  assert.equal(found.featureConfidence.mouth,0);
  assert.equal((await secondLook().run()).length,0);
  const [supported]=await secondLook({profile:true,repeated:true}).run();
  assert.equal(supported.featureConfidence.mouth,1);
});

test('a canceled or full upload never opens additional views',async()=>{
  const {calls,run}=secondLook();
  const abort=new AbortController();
  abort.abort();
  await assert.rejects(run([],{signal:abort.signal}),{name:'AbortError'});
  assert.equal((await run([face(100,100)],{maxFaces:1})).length,0);
  assert.deepEqual(calls,[]);
});
