const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const code = fs.readFileSync(path.join(__dirname,'..','still-evidence.js'),'utf8');

function fixture(x) {
  return { anchors:{leftEye:{x:x-20,y:85},rightEye:{x:x+20,y:85},nose:{x,y:105},mouth:{x,y:125}},mesh:[] };
}

function hit(x) {
  return {confidence:.98,box:{x:x-43,y:55,width:86,height:100},nose:{x,y:105},
    eyes:[{x:x-20,y:85},{x:x+20,y:85}],mouthCorners:[{x:x-11,y:125},{x:x+11,y:125}]};
}

function setup(detect = async()=>[], detectMany, data) {
  const window = {ClownMesh:{detect},ClownLandmarks:detectMany ? {detectMany} : undefined};
  const source = {width:680,height:520};
  const document = {createElement:()=>{
    const canvas={};
    canvas.getContext=()=>({setTransform(...transform){canvas.transform=transform;},drawImage(){},
      getImageData:()=>({data}),putImageData(){}});
    return canvas;
  }};
  vm.runInNewContext(code,{window,document,AbortController,setTimeout,clearTimeout});
  return {source,mesh:window.ClownMesh,filter:window.ClownStillEvidence.filter};
}

test('rejects an isolated unsupported fit, and never treats a shifted detection as corroboration', async () => {
  const {source,filter}=setup();
  const face=fixture(100);
  const filtered=await filter(source,[face],{loadYuNet:async()=>({detect:async canvas=>canvas===source?[hit(160)]:[]})});
  assert.equal(filtered.length,0);
});

test('keeps measured neighbors in a corroborated group', async () => {
  const {source,filter}=setup();
  const faces=[fixture(100),fixture(260)];
  const filtered=await filter(source,faces,{loadYuNet:async()=>({detect:async()=>[hit(100)]})});
  assert.equal(filtered.length,2);
  assert.equal(filtered[1],faces[1]);
});

test('a newly recovered wearer does not vouch for an unrelated initial fit', async () => {
  const {source,filter}=setup();
  const faces=[fixture(100),{...fixture(260),fromGroupRecovery:true}];
  const filtered=await filter(source,faces,{loadYuNet:async()=>({detect:async()=>[hit(260)]})});
  assert.equal(filtered.length,1);
  assert.equal(filtered[0],faces[1]);
});

test('keeps a measured profile without certifying another unsupported fit', async () => {
  const {source,filter}=setup();
  const turned={...fixture(100),profile:true,profileSpan:48,leftEyeOpacity:1};
  const faces=[turned,fixture(260)];
  const filtered=await filter(source,faces,{loadYuNet:async()=>({detect:async()=>[]})});
  assert.equal(filtered.length,1);
  assert.equal(filtered[0],turned);
});

test('agreement in a close crop does not keep an unrelated detection', async () => {
  const wearer=fixture(100);
  const cropFit=fixture(80);
  for (const point of Object.values(cropFit.anchors)) point.y-=20;
  let calls=0;
  const {source,filter}=setup(async()=>++calls===2?[cropFit]:[]);
  const filtered=await filter(source,[wearer,fixture(260)],{
    proposals:[{...wearer,confidence:.97}],
    loadYuNet:async()=>({detect:async()=>[]}),
  });
  assert.equal(filtered.length,1);
  assert.equal(filtered[0],wearer);
});

test('recovery of a tilted face needs matching points from both detectors', async () => {
  const wearer=fixture(100);
  const angle=.72;
  for (const point of Object.values(wearer.anchors)) {
    const x=point.x-100, y=point.y-100;
    point.x=100+x*Math.cos(angle)-y*Math.sin(angle);
    point.y=100+x*Math.sin(angle)+y*Math.cos(angle);
  }
  const fromCrop=canvas=>{
    const [a,b,c,d,e,f]=canvas.transform;
    const anchors=Object.fromEntries(Object.entries(wearer.anchors).map(([key,{x,y}])=>
      [key,{x:a*x+c*y+e,y:b*x+d*y+f}]));
    return {anchors,confidence:.99};
  };
  async function recover(agrees) {
    const {source,filter}=setup(async canvas=>canvas.width===256 ? [fromCrop(canvas)] : [],async canvas=>{
      const sparse=fromCrop(canvas);
      if (!agrees) sparse.anchors.mouth.y+=26;
      return [sparse];
    });
    return filter(source,[wearer,fixture(260)],{loadYuNet:async()=>({detect:async()=>[]})});
  }
  const found=await recover(true);
  assert.equal(found.length,1);
  assert.equal(found[0],wearer);
  assert.equal((await recover(false)).length,0);

  wearer.anchors.nose={x:wearer.anchors.rightEye.x+3,y:wearer.anchors.rightEye.y+3};
  const [upturned]=await recover(true);
  assert.equal(upturned.rightEyeOpacity,0);
  assert.equal(upturned.leftEyeOpacity,undefined);
});

test('a verified reflective eye band recovers the wearer but suppresses uncertain lower paint', async () => {
  const face={...fixture(100),mesh:undefined};
  const cropFit={confidence:.995,anchors:Object.fromEntries(Object.entries(face.anchors)
    .map(([name,{x,y}])=>[name,{x:80+(x-100)*160/216,y:80+(y-100)*160/216}]))};
  const proposals=[{...face,confidence:.97},{...face,confidence:.95}];
  for (const reflective of [false,true]) {
    const data=new Uint8ClampedArray(160*160*4);
    for (let y=0;y<160;y++) for (let x=0;x<160;x++) {
      const lens=y>=64 && y<=74;
      data.set(lens ? (reflective && x>80 ? [44,70,80,255] : [66,51,46,255]) : [164,131,117,255],(y*160+x)*4);
    }
    let calls=0;
    const {source,filter}=setup(undefined,async()=>{calls++;return [cropFit];},data);
    const fits=await filter(source,[face],{proposals,loadYuNet:async()=>({detect:async()=>[]})});
    assert.equal(calls,reflective?2:0);
    assert.equal(fits.length,reflective?1:0);
    if (reflective) {
      assert.equal(fits[0].anchors,face.anchors);
      assert.equal(fits[0].leftEyeOpacity,0);
      assert.equal(fits[0].rightEyeOpacity,1);
      assert.equal(fits[0].noseOpacity,0);
      assert.equal(fits[0].mouthOpacity,0);
    }
  }
});

test('keeps traced illustration and unavailable-verification fallbacks usable', async () => {
  const {source,filter}=setup();
  const face={...fixture(100),inkEyes:[{x:85,y:89}]};
  let ran=false;
  const faces=[face];
  const filtered=await filter(source,faces,{loadYuNet:async()=>{ran=true;throw Error('unavailable')}});
  assert.equal(filtered[0],face);
  assert.equal(ran,false);
  const fallback=[fixture(100)];
  assert.equal(await filter(source,fallback,{loadYuNet:async()=>{throw Error('unavailable')}}),fallback);
});

test('an unsupported reflected crop must also survive a centered view before it certifies a group', async () => {
  const first=fixture(100), neighbor=fixture(260);
  const reflected={anchors:Object.fromEntries(Object.entries(first.anchors)
    .map(([name,{x,y}])=>[name,{x:80+(x-100)*160/216,y:80+(y-100)*160/216}]))};
  const {source,filter,mesh}=setup(async()=>[reflected]);
  const options={loadYuNet:async()=>({detect:async()=>[]})};
  mesh.detectInBox=async()=>[fixture(400)];
  assert.equal((await filter(source,[first,neighbor],options)).length,0);
  mesh.detectInBox=async(_source,_box,_signal,mirror)=>mirror?[first]:[];
  const group=await filter(source,[first,neighbor],options);
  assert.equal(group.length,2);
  assert.equal(group[0],first);
  assert.equal(group[1],neighbor);
});

test('extra crowd meshes must repeat independently even when the group is trusted',async()=>{
  const {source,filter,mesh}=setup();
  const first=fixture(100), hand=fixture(260), real=fixture(400);
  mesh.initialStillBatch=1;
  const firstBatch={...first,fromFullFrame:true};
  mesh.detectInBox=async(_,box,signal,mirror)=>box.width>120 && mirror ? [real] : [];
  const result=await filter(source,[firstBatch,hand,real],{loadYuNet:async()=>({detect:async()=>[hit(100)]})});
  assert.equal(result.length,2);
  assert.equal(result[0],firstBatch);
  assert.equal(result[1],real);
});
