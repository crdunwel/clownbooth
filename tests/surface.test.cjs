const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');

const surface=import('../assets/vision/surface.mjs');
const points={leftEye:{x:96,y:90},rightEye:{x:160,y:90},nose:{x:128,y:130},mouth:{x:128,y:174}};
const span=64;
const profile={anchors:points,profile:true,profileSpan:span,fromProfilePoints:true,leftEyeOpacity:1,rightEyeOpacity:0};
const hair=1,hand=2,skin=3;
const mask=()=>new Uint8Array(256*256).fill(skin);
function patch(ids,label,{x,y},radius=16) {
  for(let row=y-radius;row<=y+radius;row++) ids.fill(label,row*256+x-radius,row*256+x+radius+1);
}

test('the packed surface model expands to the reference TFLite bytes and rejects malformed layouts',async()=>{
  const {unpack}=await surface;
  const data=Uint8Array.from(readFileSync(join(__dirname,'../assets/vision/surface.bin')));
  const model=unpack(data.buffer);
  assert.equal(createHash('sha256').update(model).digest('hex'),
    '9e13affaae97094866d2b2079713029c19b2754e92452c82d0e9185b6b3a33fe');
  assert.throws(()=>unpack(data.buffer.slice(1)),/Invalid surface model/);
  new DataView(data.buffer).setUint32(148,17,true); // incomplete first block
  assert.throws(()=>unpack(data.buffer),/Invalid surface tensor/);
});

test('empty masks, unoccluded faces, collars and peripheral hair keep the original paint',async()=>{
  const {identify}=await surface;
  assert.equal(identify(new Uint8Array(256*256),points,{},span),null);
  for(const face of [{},profile]) {
    const ids=mask();
    assert.equal(identify(ids,points,face,span),null);
    ids.fill(hair,0,256*53);
    ids.fill(hand,256*212);
    assert.equal(identify(ids,points,face,span),null);
    assert.equal(identify(ids.fill(hair),points,face,span),null);
  }
});

test('hair across the visible lid protects just that eye on either profile',async()=>{
  const {identify}=await surface;
  for(const left of [true,false]) {
    const face={...profile,leftEyeOpacity:Number(left),rightEyeOpacity:Number(!left)};
    const near=left?'leftEye':'rightEye',far=left?'rightEye':'leftEye';
    const ids=mask();
    patch(ids,hair,points[far]);
    assert.equal(identify(ids,points,face,span),null);
    patch(ids,hair,points[near],22);
    const result=identify(ids,points,face,span);
    assert.equal(result.hairMask,true);
    assert.deepEqual(result.hidden,{[near]:true});
  }
});

test('a partial hand clips paint but a covered mouth and nearby fingers can hide separate marks',async()=>{
  const {identify}=await surface;
  const ids=mask();
  patch(ids,hand,{x:points.mouth.x+16,y:points.mouth.y});
  const partial=identify(ids,points,profile,span);
  assert.equal(partial.handMask,true);
  assert.deepEqual(partial.hidden,{});
  patch(ids,hand,points.mouth,22);
  assert.deepEqual(identify(ids,points,profile,span).hidden,{mouth:true});
  patch(ids,hand,{x:points.leftEye.x-22,y:points.leftEye.y});
  assert.deepEqual(identify(ids,points,profile,span).hidden,{mouth:true,leftEye:true});
});

test('a nose reaching the silhouette requests local clipping only on a recovered profile',async()=>{
  const {identify}=await surface;
  const ids=mask();
  const turned={...points,nose:{x:181,y:130}};
  for(let y=0;y<256;y++) ids.fill(0,y*256+184,(y+1)*256);
  const result=identify(ids,turned,profile,span);
  assert.equal(result.contour,true);
  assert.deepEqual(result.hidden,{});
  assert.equal(identify(ids,turned,{},span),null);
  assert.equal(identify(ids,turned,{...profile,noseOpacity:0},span),null);
});

test('another face can cover the profile nose even when the segmentation labels both as skin',async t=>{
  const {inspect}=await surface;
  const calls=[];
  let edge=120;
  const ctx={
    setTransform(){},drawImage(){},resetTransform(){},putImageData(){},
    createImageData:()=>({data:new Uint8ClampedArray(256*256*4)}),
    isPointInPath:(_,x)=>x>=edge,isPointInStroke:()=>false,
    fill:()=>calls.push('fill'),stroke:()=>calls.push('stroke')
  };
  global.document={createElement:()=>({getContext:()=>ctx})};
  global.Path2D=class {lineTo(){} closePath(){}};
  t.after(()=>{delete global.document;delete global.Path2D;});
  const model={segment:()=>({categoryMask:{getAsUint8Array:mask,close:()=>calls.push('close')}})};
  const rival={mesh:Array(478).fill(points.nose),anchors:points};
  const task={face:profile,box:{x:0,y:0,side:256},span,rival};
  const fit=inspect(model,{},task);
  assert.equal(fit.overlap,true);
  assert.deepEqual(fit.hidden,{});
  assert.deepEqual(calls,['close','fill','stroke']);
  edge=80; // A rival covering the near eye cannot establish which face is in front.
  assert.equal(inspect(model,{},task),null);
  assert.deepEqual(calls,['close','fill','stroke','close']);
});

test('routine, tiny, illustrated and cancelled scans skip surface downloads',async()=>{
  const window={ClownVision:{},ClownAssets:{url:()=>assert.fail('unexpected asset request')}};
  const ctx={resetTransform(){},clearRect(){},setTransform(){},drawImage(){},
    getImageData:()=>({data:new Uint8ClampedArray(96*96*4).fill(100)})};
  const document={createElement:()=>({getContext:()=>ctx})};
  const code=readFileSync(join(__dirname,'../occlusion.js'),'utf8');
  new Function('window','document',code)(window,document);
  const {protect}=window.ClownOcclusion;
  await protect({},[]);
  for(const face of [{anchors:points,mesh:Array(478)}, {...profile,profileSpan:12}, {...profile,inkEyes:[true]}]) {
    await protect({},[face]);
    assert.equal(face.occlusion,undefined);
  }
  await assert.rejects(protect({},[profile],AbortSignal.abort()),{name:'AbortError'});
});

test('a second crop must confirm a dark eye or an isolated hand label at a profile tip',async t=>{
  const {inspect}=await surface;
  const ctx={setTransform(){},drawImage(){},resetTransform(){},putImageData(){},
    createImageData:()=>({data:new Uint8ClampedArray(256*256*4)})};
  global.document={createElement:()=>({getContext:()=>ctx})};
  t.after(()=>{delete global.document;});
  for(const [face,k,label] of [[profile,'nose',hand],[{anchors:points},'rightEye',hand],[{anchors:points},'leftEye',hair]]) {
    const task={face,span:40,box:{x:0,y:0,side:256}};
    for (const confirmed of [false,true]) {
      const first=mask(),second=mask(),closeScale=256/(4.2*task.span);
      patch(first,label,points[k],11);
      if(confirmed) patch(second,label,{
        x:Math.round(128+(points[k].x-128)*closeScale),
        y:Math.round(128+(points[k].y-128)*closeScale)
      },16);
      const masks=[first,second];
      const model={segment:()=>({categoryMask:{getAsUint8Array:()=>masks.shift(),close(){}}})};
      const fit=inspect(model,{},task);
      assert.equal(masks.length,0);
      if(confirmed) assert.deepEqual(fit.hidden,{[k]:true});
      else assert.equal(fit,null);
    }
  }
});

test('a shadow on the jaw does not suppress the lip when the closer view disagrees',async t=>{
  const {inspect}=await surface;
  const ctx={setTransform(){},drawImage(){},resetTransform(){},putImageData(){},
    createImageData:()=>({data:new Uint8ClampedArray(256*256*4)})};
  global.document={createElement:()=>({getContext:()=>ctx})};
  t.after(()=>{delete global.document;});
  const first=mask();
  patch(first,hand,points.mouth);
  patch(first,0,points.leftEye);
  const masks=[first,mask()];
  const model={segment:()=>({categoryMask:{getAsUint8Array:()=>masks.shift(),close(){}}})};
  const task={face:{anchors:points},span,box:{x:0,y:0,side:256}};
  assert.equal(inspect(model,{},task),null);
  assert.equal(masks.length,0);
});
