const {test}=require('node:test');
const assert=require('node:assert/strict');
const {join}=require('node:path');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');

const model=import('../assets/vision/profile-points.mjs');
const source={width:360,height:220};
const api={};
runInNewContext(readFileSync(join(__dirname,'../group-recovery.js'),'utf8'),
  {window:api,AbortController,setTimeout,clearTimeout});
const {profileHints,profiles}=api.ClownGroupRecovery;

test('the packed profile models reproduce training probes and reject corrupted or incomplete data',async()=>{
  const {decode,predict}=await model;
  const input=Float32Array.from({length:2304},(_,i)=>i%71/20-1.75);
  for (const [local,name,indices,values] of [
    [false,'points',[0,1,6,8,11,15],[-12.968746,.202456,-.123935,-.149561,-1.556141,-1.943168]],
    [true,'local',[0,31,155,248,403],[-4.760367,-5.968319,-5.874454,-5.390908,-7.162455]]
  ]) {
    const bytes=Uint8Array.from(readFileSync(join(__dirname,'../assets/vision/profile-'+name+'.bin')));
    const net=decode(bytes.buffer,local);
    const result=predict(net,input);
    assert.equal(result.length,local?432:16);
    indices.forEach((index,i)=>assert.ok(Math.abs(result[index]-values[i])<.0001));
    assert.throws(()=>decode(bytes.buffer.slice(0,-4),local));
    new Float32Array(bytes.buffer)[0]=NaN;
    assert.throws(()=>decode(bytes.buffer,local));
  }
});

function sample(turn=1) {
  const point=(x,y)=>({x:120+turn*x,y,support:.95});
  const eye=point(0,80),far=point(8,80),nose=point(23,98),mouth=point(10,119);
  const anchors={leftEye:turn>0?eye:far,rightEye:turn>0?far:eye,nose,mouth};
  const hint={box:{height:100,width:77,x:80,y:40},confidence:.88,turn,anchors};
  const views=[-1,0,1].map(d=>({score:.91,points:[
    point(d,80),point(24+d,98),point(11+d,119),point(-42,78),point(3,138)
  ]}));
  const local=views.map(v=>v.points.slice(0,3).map(p=>({...p,score:.8})));
  return {hint,views,local};
}

test('only consider separate turned heads and avoid model loading for routine stills',async()=>{
  const {hint}=sample();
  assert.equal(profileHints([],[hint])[0].turn,1);
  assert.equal(profileHints([],[sample(-1).hint])[0].turn,-1);
  assert.equal(profileHints([hint],[hint]).length,0);
  assert.equal(profileHints([],[{...hint,confidence:.69}]).length,0);
  const frontal={...hint,anchors:{...hint.anchors,nose:{x:124,y:95}}};
  assert.equal(profileHints([],[frontal]).length,0);
  api.ClownAssets={url:()=>assert.fail('unnecessary model request')};
  const raw={box:hint.box,confidence:hint.confidence,eyes:[hint.anchors.leftEye,hint.anchors.rightEye],
    mouthCorners:[hint.anchors.mouth,hint.anchors.mouth],nose:hint.anchors.nose};
  assert.equal((await profiles(source,[hint],{maxFaces:24},[raw])).length,0);
  assert.equal((await profiles(source,[],{maxFaces:24},[])).length,0);
  const controller=new AbortController();
  controller.abort();
  await assert.rejects(profiles(source,[],{maxFaces:24,signal:controller.signal},[raw]),{name:'AbortError'});
});

test('a profile keeps the four editing handles but paints just the near eye in either direction',async()=>{
  const {combine,refine}=await model;
  for (const turn of [1,-1]) {
    const {hint,views,local}=sample(turn);
    const earlier=structuredClone(hint);
    const face=refine(combine(source,hint,views),hint,local);
    assert.ok(face.profile && face.fromProfilePoints);
    assert.deepEqual(hint,earlier);
    assert.deepEqual(Object.keys(face.anchors).sort(),['leftEye','mouth','nose','rightEye']);
    assert.equal(face.leftEyeOpacity,Number(turn===1));
    assert.equal(face.rightEyeOpacity,Number(turn===-1));
    assert.equal(face.mouthOpacity,1);
    assert.equal(face.noseOpacity,1);
    assert.ok(face.anchors.rightEye.x>face.anchors.leftEye.x);
  }
});

test('withhold each ambiguous mark independently and skip unstable or contradictory fits',async()=>{
  const {combine,refine}=await model;
  for (const k of [1,2]) {
    const {hint,views,local}=sample();
    for (const points of local) points[k].score=.08;
    const face=refine(combine(source,hint,views),hint,local);
    assert.equal(face.noseOpacity,Number(k!==1));
    assert.equal(face.mouthOpacity,Number(k!==2));
    for (const points of local) points[3-k].score=0;
    assert.equal(refine(combine(source,hint,views),hint,local),null);
  }
  const {hint,views,local}=sample();
  local[0][0].x+=24;
  assert.equal(refine(combine(source,hint,views),hint,local),null);
  views[0].points[0].x-=35;
  assert.equal(combine(source,hint,views),null);
  assert.equal(combine(source,hint,sample(-1).views),null);
  assert.equal(combine(source,hint,sample().views.map(v=>({...v,score:.2}))),null);
});
