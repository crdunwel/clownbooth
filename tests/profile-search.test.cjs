const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {test}=require('node:test');
const {runInNewContext}=require('node:vm');
const model=import('../assets/vision/profile.mjs');
const source={width:450,height:350};
const point=(x,y)=>({x,y});
function view(turn=1) {
  const eye=point(150,100), hidden=point(150+8*turn,100);
  return {profile:true,profileSpan:40,leftEyeOpacity:Number(turn>0),rightEyeOpacity:Number(turn<0),
    noseOpacity:1,mouthOpacity:1,
    anchors:{leftEye:turn>0?eye:hidden,rightEye:turn>0?hidden:eye,
      nose:point(150+turn*26,121),mouth:point(150+turn*17,142)}};
}
const hint=turn=>({cx:150,cy:120,size:120,mirror:turn>0});

test('packed classifier has the complete stage set and rejects truncated downloads',async()=>{
  const {decode}=await model;
  const bytes=Uint8Array.from(readFileSync(join(__dirname,'../assets/vision/profile.bin')));
  const stages=decode(bytes.buffer);
  assert.equal(stages.length,26);
  assert.equal(stages.reduce((s,stage)=>s+stage.trees.length,0),2609);
  assert.throws(()=>decode(bytes.buffer.slice(0,-1)));
});

test('opposite profiles keep the near eye and suppress only an unstable nose or mouth',async()=>{
  const {agree}=await model;
  for(const turn of [1,-1]) {
    for(const key of ['nose','mouth']) {
      const b=view(turn);
      b.anchors[key].y+=12;
      const result=agree(view(turn),b,hint(turn),source);
      assert.equal(result.leftEyeOpacity,Number(turn>0));
      assert.equal(result.rightEyeOpacity,Number(turn<0));
      assert.equal(result[key+'Opacity'],0);
      assert.equal(result[key==='nose'?'mouthOpacity':'noseOpacity'],1);
      assert.ok(result.featureConfidence[key]<.25);
    }
  }
});

test('reject mismatched directions, unrelated eyes and crops with only one supported point',async()=>{
  const {agree}=await model;
  assert.equal(agree(view(),view(-1),hint(1),source),null);
  assert.equal(agree(view(),view(),hint(-1),source),null);
  const moved=view();
  moved.anchors.leftEye.x+=30;
  assert.equal(agree(view(),moved,hint(1),source),null);
  const obscured=view();
  obscured.anchors.nose.y+=10;
  obscured.anchors.mouth.y+=12;
  assert.equal(agree(view(),obscured,hint(1),source),null);
});

test('a profile proposal on a bright letter cannot establish a frontal face',async()=>{
  const {eyeEvidence}=await model;
  const saved=global.document;
  const pixels=new Uint8ClampedArray(36*6*4);
  global.document={createElement:()=>({getContext:()=>({
    setTransform(){},drawImage(){},getImageData:()=>({data:pixels})
  })})};
  try {
    const a={leftEye:point(15,20),rightEye:point(45,20)};
    pixels.fill(185);
    assert.equal(eyeEvidence(source,a),false);
    for(let y=0;y<6;y++) pixels.fill(50,4*(36*y+15),4*(36*y+21));
    assert.equal(eyeEvidence(source,a),false);
    for(let y=0;y<6;y++) pixels.fill(30,4*36*y,4*(36*y+6));
    assert.equal(eyeEvidence(source,a),true);
  } finally {global.document=saved;}
});

test('skip profile downloads for a prominent portrait and honor cancellation',async()=>{
  const window={ClownAssets:{url(){throw Error('unexpected model request');}}};
  runInNewContext(readFileSync(join(__dirname,'../edge-profile.js'),'utf8'),{window});
  const face={anchors:{leftEye:point(100,120),rightEye:point(225,120)}};
  const api=window.ClownEdgeProfile;
  assert.equal((await api.search(source,[face],{maxFaces:12})).length,0);
  await assert.rejects(api.search(source,[],{signal:AbortSignal.abort(),maxFaces:12}),{name:'AbortError'});
  const {recover}=await model;
  await assert.rejects(recover(source,[],[],AbortSignal.abort(),12),{name:'AbortError'});
  assert.deepEqual(await recover(source,[face],[],new AbortController().signal,1),[]);
});
