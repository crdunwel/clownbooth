const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const source = readFileSync(join(__dirname, '..', 'photo.js'), 'utf8');
const point = (x,y) => ({x,y});
const proposal = {
  confidence:.91, box:{x:55,y:30,width:95,height:100},
  eyes:[point(89,60),point(119,60)], nose:point(133,82),
  mouthCorners:[point(113,99),point(131,99)]
};

// Simulate only the browser/detector boundaries. The public still/animation
// fitters run the actual geometry, visibility and image-evidence checks.
function setup({search='?yunet=1', eyeInk=true, secondEye=false, painted=[], dense=[], crop=[], timers=setTimeout, detect=async () => [proposal]}={}) {
  const calls = {yuNet:0,crops:0};
  const picture = {width:200,height:150};
  const document = {createElement() {
    return {getContext() { return {
      translate(){}, scale(){}, drawImage(){},
      getImageData(x,y,width,height) {
        const data = new Uint8ClampedArray(width*height*4).fill(180);
        for (const eye of [eyeInk && 89, secondEye && 119].filter(Boolean)) {
          for (let y=58;y<=62 && y<height;y++) for (let x=eye-5;x<=eye+5 && x<width;x++) {
            const i = 4*(y*width+x);
            data[i]=data[i+1]=data[i+2]=30;
          }
        }
        return {width,height,data};
      }
    }; }};
  }};
  const window = {
    location:{search}, ClownLandmarks:{detectMany:async()=>[]},
    ClownDrawing:{fit:(frame,faces) => faces.length ? faces : typeof painted==='function' ? painted(frame.source) : painted},
    ClownMesh:{
      animationDetect:async()=>dense, detect:async()=>dense,
      detectInBox:async()=>{calls.crops++;return crop;},
      sameFace:()=>false
    },
    ClownYuNet:{detect:(canvas,signal)=>{calls.yuNet++;return detect(canvas,signal);}}
  };
  runInNewContext(source,{window,document,setTimeout:timers,clearTimeout,AbortController,URLSearchParams,performance});
  return {calls,picture,api:window.ClownPhoto,window};
}

test('animation reference favors verified faces and can still choose an entirely sparse group',async()=>{
  const a={leftEye:point(40,35),rightEye:point(55,36),nose:point(48,45),mouth:point(49,54)};
  const sparse={anchors:a,inferred:true}, measured={anchors:a,mesh:[point(48,45)]};
  const ink={anchors:a,inferred:true,inkEyes:[{rx:.1,ry:.1},null]};
  async function reference(rows) {
    const {picture,api}=setup({search:'',painted:canvas=>rows[canvas.index]});
    const clip={poster:{...picture,index:0},frameCount:rows.length,async *frames(signal,indices) {
      for (const index of indices) yield {index,canvas:{...picture,index}};
    }};
    return (await api.fitAnimation(clip,new AbortController().signal)).fitFrameIndex;
  }
  assert.equal(await reference([[measured],[sparse,sparse],[measured]]),0);
  assert.equal(await reference([[sparse,sparse],[measured],[measured,ink]]),2);
  assert.equal(await reference([[sparse],[sparse,sparse],[sparse]]),1);
});

test('animation YuNet is opt-in and skips confident fits and blank intermediate frames', async () => {
  for (const search of ['', '?yunet=0']) {
    const {calls,picture,api} = setup({search});
    assert.equal((await api.animationFaces(picture,undefined,{search:true})).length,0);
    assert.equal(calls.yuNet,0);
  }
  const baseline = {anchors:{leftEye:point(90,60),rightEye:point(115,60),nose:point(104,80),mouth:point(104,97)}};
  for (const prior of [{painted:[baseline]}, {dense:[baseline]}]) {
    const {calls,picture,api} = setup(prior);
    assert.equal((await api.animationFaces(picture,undefined,{search:true}))[0],baseline);
    assert.equal(calls.yuNet,0);
  }
  const {calls,picture,api} = setup();
  assert.equal((await api.animationFaces(picture,undefined,{search:false})).length,0);
  assert.equal(await api.fit(picture,true),null);
  assert.equal(calls.yuNet,0);
});

test('a corroborated dense profile wins and sparse profiles paint only the supported eye', async () => {
  const profile = {anchors:{leftEye:proposal.eyes[0],rightEye:proposal.eyes[1],nose:proposal.nose,mouth:point(122,99)},
    profile:true,leftEyeOpacity:1,rightEyeOpacity:0};
  const result = setup({crop:[profile]});
  assert.equal((await result.api.animationFaces(result.picture,undefined,{search:true}))[0],profile);
  assert.equal(result.calls.crops,1);
  // Reject both the wrong visible eye and a frontal fit for the same profile.
  for (const crop of [[], [{...profile,leftEyeOpacity:0,rightEyeOpacity:1}], [{...profile,profile:false}]]) {
    const {calls,picture,api} = setup({crop});
    const [fit] = await api.animationFaces(picture,undefined,{search:true});
    assert.equal(calls.yuNet,1);
    assert.equal(calls.crops,2);
    assert.deepEqual(Object.keys(fit.anchors),['leftEye','rightEye','nose','mouth']);
    assert.equal(fit.inferred,true);
    assert.deepEqual([fit.leftEyeOpacity,fit.rightEyeOpacity,fit.noseOpacity,fit.mouthOpacity],[1,0,0,0]);
    assert.ok(Math.hypot(fit.anchors.leftEye.x-89,fit.anchors.leftEye.y-60)<7);
  }
});

test('frontal sparse fits require visible evidence around both eyes', async () => {
  const front = {...proposal,nose:point(105,83),mouthCorners:[point(94,99),point(114,99)]};
  for (const secondEye of [false,true]) {
    const {picture,api} = setup({secondEye,detect:async()=>[front]});
    const found = await api.animationFaces(picture,undefined,{search:true});
    assert.equal(found.length,Number(secondEye));
    if (secondEye) {
      assert.equal(found[0].inferred,true);
      assert.equal(found[0].anchors.mouth.x,104);
    }
  }
});

test('flat pixels, weak scores and impossible landmark geometry leave the frame empty', async () => {
  for (const opts of [{eyeInk:false},{detect:async()=>[{...proposal,confidence:.89}]},
      {detect:async()=>[{...proposal,eyes:[point(100,60),point(100,60)]}]}]) {
    const {picture,api} = setup(opts);
    assert.equal((await api.animationFaces(picture,undefined,{search:true})).length,0);
  }
});

test('still image uploads use the same four editable guides', async () => {
  const {calls,picture,api} = setup({search:''});
  const fit = await api.fit(picture,false);
  assert.equal(calls.yuNet,1);
  assert.equal(fit.detected,true);
  assert.equal(fit.faces.length,1);
  assert.equal(fit.anchors,fit.faces[0].anchors);
  assert.equal(Object.keys(fit.anchors).length,4);
});

test('still image uploads skip the extra detector if they already have a face', async () => {
  const face = {anchors:{leftEye:point(90,60),rightEye:point(115,60),nose:point(104,80),mouth:point(104,97)}};
  const {calls,picture,api} = setup({search:'',dense:[face]});
  const fit = await api.fit(picture);
  assert.equal(fit.faces[0],face);
  assert.equal(calls.yuNet,0);
});

test('a still verifies newly recovered group members while the preview probe keeps its fast fit', async () => {
  const face = {anchors:{leftEye:point(90,60),rightEye:point(115,60),nose:point(104,80),mouth:point(104,97)}};
  const second = {anchors:{leftEye:point(143,62),rightEye:point(161,60),nose:point(152,76),mouth:point(152,86)}};
  const {picture,api,window} = setup({search:'',dense:[face]});
  const stages = [];
  window.ClownGroupRecovery={async recover(source,faces) {
    assert.equal(source,picture);
    assert.equal(faces.length,1);
    stages.push('group');
    return [second];
  }};
  window.ClownStillEvidence={async filter(source,faces) {
    assert.equal(source,picture);
    assert.equal(faces[1],second);
    stages.push('verify');
    return faces.slice(1);
  }};
  assert.equal((await api.fit(picture)).faces[0],second);
  assert.equal((await api.fit(picture,true)).faces[0],face);
  assert.deepEqual(stages,['group','verify']);
});

test('an optional detector error falls back and cancelling an active scan aborts it', async () => {
  const fail = setup({detect:async()=>{throw Error('Unavailable');}});
  for (let i=0;i<2;i++) assert.equal((await fail.api.animationFaces(fail.picture,undefined,{search:true})).length,0);
  assert.equal(fail.calls.yuNet,1);
  const controller = new AbortController();
  let started;
  const waiting = new Promise(resolve=>{started=resolve;});
  const hanging = setup({detect:async(canvas,signal)=>{
    started(signal); return new Promise(()=>{});
  }});
  const task = hanging.api.animationFaces(hanging.picture,controller.signal,{search:true});
  const signal = await waiting;
  controller.abort();
  await assert.rejects(task,{name:'AbortError'});
  assert.equal(signal.aborted,true);
});

test('a stalled optional model yields the ordinary empty result at the deadline', async () => {
  let finish, started;
  const waiting = new Promise(resolve => { started=resolve; });
  const {calls,picture,api} = setup({detect:async(canvas,signal)=>{
    started(signal); return new Promise(()=>{});
  },timers(fn,delay) {
    assert.equal(delay,2500);
    finish=fn;
  }});
  const task = api.animationFaces(picture,undefined,{search:true});
  const signal = await waiting;
  finish();
  assert.equal((await task).length,0);
  assert.equal(signal.aborted,true);
  assert.equal((await api.animationFaces(picture,undefined,{search:true})).length,0);
  assert.equal(calls.yuNet,1);
});

test('a second opinion can fade a far eye without shifting a single anchor', async () => {
  const anchors={leftEye:point(89,60),rightEye:point(99,60),nose:point(108,79),mouth:point(98,100)};
  const sparse={anchors,inferred:true,confidence:.98};
  const hit={...proposal,eyes:[point(90,60),point(101,60)],nose:point(108,78),
    mouthCorners:[point(95,99),point(103,99)]};
  for (const search of [true,false]) {
    const {api,calls,picture}=setup({painted:[sparse],detect:async()=>[hit]});
    const [face]=await api.animationFaces(picture,undefined,{search});
    assert.equal(calls.yuNet,1);
    assert.equal(calls.crops,0);
    assert.equal(face.anchors,anchors);
    assert.equal(face.rightEyeOpacity,0);
    assert.equal(face.leftEyeOpacity,undefined);
    assert.equal(face.noseOpacity,undefined);
    assert.equal(face.mouthOpacity,undefined);
  }
  const overlapping=setup({painted:[sparse,{...sparse}],detect:async()=>[hit]});
  const group=await overlapping.api.animationFaces(overlapping.picture,undefined,{search:true});
  assert.ok(group.every(f=>f.rightEyeOpacity===undefined));
  const moderate={...hit,eyes:[point(89,60),point(104,60)]};
  const test=setup({painted:[sparse],detect:async()=>[moderate]});
  const [moderated]=await test.api.animationFaces(test.picture,undefined,{search:true});
  assert.ok(moderated.rightEyeOpacity>0 && moderated.rightEyeOpacity<1);
  for (const detect of [async()=>[],async()=>[{...hit,nose:point(82,79)}],async()=>[hit,hit],async()=>{throw Error('Unavailable')}]) {
    const {api,picture}=setup({painted:[sparse],detect});
    assert.equal((await api.animationFaces(picture,undefined,{search:true}))[0],sparse);
  }
  for (const recorded of [{...sparse,profile:true},{...sparse,inkEyes:[]},{...sparse,inferred:false}]) {
    const {api,picture,calls}=setup({painted:[recorded],detect:async()=>[hit]});
    assert.equal((await api.animationFaces(picture,undefined,{search:true}))[0],recorded);
    assert.equal(calls.yuNet,0);
  }
});

test('lower-scored profile hints stay out of the mesh, group, probe and animation paths',async()=>{
  const hints=[.72,.81,.91].map(confidence=>({...proposal,confidence}));
  const {picture,api,window,calls}=setup({search:'',detect:async()=>hints});
  const passes=[];
  window.ClownGroupRecovery={
    async review(canvas,faces,{loadYuNet}) {
      const detector=await loadYuNet();
      const full=await detector.detect(canvas);
      const group=await detector.detect(canvas,undefined,{groupTile:true});
      passes.push([full.map(h=>h.confidence),group.map(h=>h.confidence)]);
      return [];
    },
    async profiles(canvas,faces,options,all) {
      passes.push(all.map(h=>h.confidence));
      return [];
    }
  };
  await api.fit(picture,true);
  await api.animationFaces(picture,undefined,{search:true});
  assert.deepEqual(passes,[]);
  await api.fit(picture,false);
  assert.deepEqual(passes,[[[.91],[.81,.91]],[.72,.81,.91]]);
  assert.equal(calls.yuNet,1);
});
