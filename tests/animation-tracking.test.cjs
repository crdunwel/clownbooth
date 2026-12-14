const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {runInNewContext} = require('node:vm');

const renderer = readFileSync(join(__dirname, '../assets/effects/gif-render.js'), 'utf8');
const width = 128, height = 80;

function anchors(x, y = 24, span = 12) {
  return {
    leftEye:{x:x-span/2,y}, rightEye:{x:x+span/2,y},
    nose:{x,y:y+span*0.45}, mouth:{x,y:y+span*0.85}
  };
}

// Give each detected face a repeatable textured patch. The renderer reads these
// pixels for cut detection, feature matching and tracking between measurements.
function frame(background, people = [], frameWidth = width) {
  const data = new Uint8ClampedArray(frameWidth*height*4);
  for (let y = 0; y < height; y++) for (let x = 0; x < frameWidth; x++) {
    let value = background;
    for (const person of people) {
      const dx = x-person.anchors.nose.x, dy = y-person.anchors.leftEye.y;
      if (Math.abs(dx) < 13 && Math.abs(dy) < 14) {
        if (person.speckled) {
          const noise = Math.sin(dx*12.9898 + dy*78.233)*43758.5453;
          value = 15 + 220*(noise-Math.floor(noise));
        } else {
          value = 100 + 98*Math.sin(dx*1.5 + dy*0.81 + person.texture);
        }
      }
    }
    const index = 4*(y*frameWidth+x);
    data[index] = data[index+1] = data[index+2] = value;
    data[index+3] = 255;
  }
  return {width:frameWidth,height,data,people};
}

function timeline(frames, options = {}) {
  return {
    width,height,frameCount:frames.length,poster:frames[0],...options,
    async *frames() {
      for (const [index,canvas] of frames.entries()) yield {index,canvas,delay:100};
    }
  };
}

function subject(guide, changes = {}) {
  return {
    anchors:guide, guideAnchors:guide, detected:true, manuallyPlaced:false,
    geometry:{inferred:true}, look:'poster look', intensity:90, adjustments:{}, baseSizes:{}, ...changes
  };
}

function createRenderer(drawingFaces, detectInBox) {
  let calls = 0, drawn = [];
  const window = {
    ClownMesh:{
      sameFace:(a,b) => Math.hypot(a.anchors.nose.x-b.anchors.nose.x,a.anchors.nose.y-b.anchors.nose.y) < 7,
      referenceFace:() => ({inferred:true}),
      detectInBox
    },
    ClownPhoto:{drawingFaces,profileFromMesh:face=>face,async animationFaces(canvas) { calls++; return canvas.people; }},
    ClownPaint:{lipIndices:[0],draw(ctx, points, look, intensity, sizes, geometry) {
      drawn.push({points,look,intensity, ...(sizes.inkLips && {inkLips:sizes.inkLips}), mouthSize:sizes.mouth, noseSize:sizes.nose, nose:sizes.noseOpacity,mouth:sizes.mouthOpacity,
        ...(sizes.featureTransforms && {transforms:sizes.featureTransforms}),
        hidden:Object.keys(sizes.hiddenFeatures || {}).filter(k=>sizes.hiddenFeatures[k]).sort(),
        eyes:[sizes.leftEyeOpacity,sizes.rightEyeOpacity],profile:sizes.profile,profileSpan:sizes.profileSpan,profileCheek:sizes.profileCheek,geometry});
    }}
  };
  // Tracking uses pixel reads from a canvas at the source's own dimensions.
  // Drawing calls are captured above so the test can assert who wore each look.
  const document = {createElement() {
    const canvas = {};
    canvas.getContext = () => ({
      canvas, drawImage(input) { this.pixels = input.data; }, getImageData() { return {data:this.pixels}; },
      resetTransform() {}, clearRect() {}, fillRect() {}, scale() {}
    });
    return canvas;
  }};
  runInNewContext(renderer,{window,document});
  return {
    get calls() { return calls; },
    facesAt:window.ClownGifRender.facesAt, placementsAt:window.ClownGifRender.placementsAt,
    trackedFacesAt:window.ClownGifRender.trackedFacesAt, trackedWearers:window.ClownGifRender.trackedWearers,
    previewEdits:window.ClownGifRender.previewEdits,
    async render(source, faces, options = {}, movie = false) {
      const counts = [], frames = [];
      const stream = window.ClownGifRender.renderFrames(source,{
        frame:source.poster, photoRect:{x:0,y:0,width,height}, faces,
        newFaceLook:{look:'new arrival',intensity:80}, onFaceCount:n => counts.push(n),
        signal:new AbortController().signal,...options
      },movie);
      for await (const _ of stream) { frames.push(drawn); drawn = []; }
      return {counts,frames};
    }
  };
}

const alice = {anchors:anchors(30), texture:0};
const aliceMoving = {anchors:anchors(35), texture:0};
const bob = {anchors:anchors(92), texture:2};
const closeUp = {anchors:anchors(62,30,23), texture:5, noseOpacity:0, mouthOpacity:0};

test('a broad cloth covering skips lip paint while dark lipstick and an exposed mouth keep it',async()=>{
  const guide=anchors(64,19,26), wearer=subject(guide);
  const face={anchors:guide,mesh:Array.from({length:478},()=>({...guide.nose,z:0}))};
  function sample(style) {
    const canvas=frame(172);
    canvas.people=[face];
    const blue=style.startsWith('blue'), lipstick=style.endsWith('lipstick');
    for (let y=34;y<72;y++) for (let x=48;x<=80;x++) {
      const u=(x-guide.mouth.x)/26,v=(y-guide.mouth.y)/26;
      const top=(style==='under the chin' ? .41 : blue ? -.12 : .07)-.29*u*u;
      const band=Math.abs(u)<.59 && v>=top && v<top+.69-.49*u*u;
      const lip=(u/.33)**2+(v/.075)**2<1;
      if (lipstick ? !lip : !band && !(style==='under the chin' && lip)) continue;
      const offset=4*(y*width+x);
      if (blue) canvas.data.set([140,206,239],offset);
      else canvas.data.fill(27+(x+y)%3,offset,offset+3);
    }
    return canvas;
  }
  for (const [style,opacity] of [['covered',0],['blue covering',0],['dark lipstick',1],['blue lipstick',1],['under the chin',1]]) {
    const {frames}=await createRenderer().render(timeline([sample(style),sample(style)]),[wearer]);
    assert.deepEqual(frames.map(row=>row[0].mouth),[opacity,opacity],style);
    assert.deepEqual(frames.map(row=>row[0].nose),[1,1],style);
  }
});

test('a motion-aligned crop can replace a sparse fit that jumps off the face',async()=>{
  const dense=shift=>{
    const guide=anchors(56+shift,29,30);
    return {anchors:guide,mesh:Array.from({length:478},()=>({...guide.nose,z:0}))};
  };
  const measured=dense(4), wrong={anchors:{...measured.anchors,leftEye:{x:33,y:38},rightEye:{x:84,y:22}}};
  function sample(shift,person) {
    const canvas=frame(42);
    for (let y=19;y<65;y++) for (let x=32+shift;x<82+shift;x++) {
      const noise=Math.sin((x-shift)*13.7+y*71.9)*15271;
      canvas.data.fill(24+205*(noise-Math.floor(noise)),4*(y*width+x),4*(y*width+x)+3);
    }
    canvas.people=[person];
    return canvas;
  }
  const original=dense(0);
  const pictures=[sample(0,original),sample(2,dense(2)),sample(4,wrong)];
  const wearer=subject(original.anchors,{geometry:original});
  let calls=0;
  const engine=createRenderer(undefined,async()=>{calls++;return [measured];});
  const fit=await engine.render(timeline(pictures),[wearer]);
  assert.equal(calls,1);
  assert.equal(fit.frames[2][0].points.leftEye.x,measured.anchors.leftEye.x);
  assert.equal(fit.frames[2][0].points.rightEye.x,measured.anchors.rightEye.x);

  const unrelated=createRenderer(undefined,async()=>[dense(57)]);
  const rejected=await unrelated.render(timeline(pictures),[wearer]);
  const originalFit=await createRenderer().render(timeline(pictures),[wearer]);
  assert.equal(JSON.stringify(rejected.frames[2]),JSON.stringify(originalFit.frames[2]));
});

test('new arrivals use their own fit, cuts clear paint, repeated renders reuse tracks',async () => {
  const engine = createRenderer();
  const source = timeline([frame(20,[alice]),frame(20,[aliceMoving,bob]),frame(20,[aliceMoving,bob]),
    frame(200),frame(200,[closeUp])]);
  const corrected = {...alice.anchors,leftEye:{...alice.anchors.leftEye,x:alice.anchors.leftEye.x-2}};
  const faces = [subject(alice.anchors,{anchors:corrected,manuallyPlaced:true})];
  const auto = await engine.render(source,faces);
  assert.deepEqual(auto.frames.map(f => f.length),[1,2,2,0,1]);
  assert.deepEqual(auto.counts,[1,2]);
  assert.equal(auto.frames[1].find(f => f.look === 'poster look').points.leftEye.x,aliceMoving.anchors.leftEye.x-2);
  assert.equal(auto.frames[1].find(f => f.look === 'new arrival').points.leftEye.x,bob.anchors.leftEye.x);
  assert.equal(auto.frames[4][0].nose,0);
  assert.equal(auto.frames[4][0].mouth,0);

  const calls = engine.calls;
  assert.deepEqual((await engine.render(source,faces)).frames,auto.frames);
  assert.equal(engine.calls,calls);
  const solo = await engine.render(source,faces,{discoverFaces:false});
  assert.deepEqual(solo.frames.map(f => f.length),[1,1,1,0,0]);
});

test('a blank poster can acquire one face, lose it and later show a group',async () => {
  const engine = createRenderer();
  const source = timeline([frame(20),frame(20,[bob]),frame(200),frame(200,[bob,alice])],{fitDetected:false});
  const auto = await engine.render(source,[subject(alice.anchors,{detected:false})]);
  assert.deepEqual(auto.frames.map(f => f.length),[0,1,0,2]);

  const calls = engine.calls;
  const before = await engine.render(source,[]);
  assert.deepEqual(before.frames.map(f => f.length),[0,0,0,0]);
  assert.equal(engine.calls,calls);
});

test('a wearer can get a look on arrival and return without styling an unrelated wearer in the same slot',async()=>{
  const engine=createRenderer();
  const stranger={anchors:bob.anchors,texture:4};
  const frames=[frame(20,[alice]),frame(20,[alice]),frame(20,[bob]),frame(20,[bob]),
    frame(220,[stranger]),frame(220,[stranger]),frame(20,[bob]),frame(20,[bob])];
  const preview=timeline(frames);
  const subjects=[subject(alice.anchors)];
  const signal=new AbortController().signal;
  const wearers=await engine.trackedWearers(preview,subjects,true,signal);
  assert.equal(wearers.length,3);
  assert.equal(wearers[0].id,'subject:0');
  const [arrival]=engine.facesAt(preview,2);
  const [other]=engine.facesAt(preview,4);
  const [returned]=engine.facesAt(preview,6);
  assert.equal(arrival.slot,other.slot,'a new scene recycles the arrival slot');
  assert.notEqual(arrival.wearerId,other.wearerId);
  assert.equal(returned.wearerId,arrival.wearerId);
  assert.ok(wearers.some(wearer=>wearer.id===arrival.wearerId && wearer.frameIndex===2));

  const pin={frameIndex:2,slot:arrival.slot,guideAnchors:arrival.anchors,anchors:arrival.anchors,
    look:'pinned',intensity:50};
  const wearerStyles={[arrival.wearerId]:{look:'arrival look',intensity:34},[wearers[0].id]:{look:'opening look'}};
  const originalCalls=engine.calls;
  const edited=await engine.render(preview,subjects,{wearerStyles,momentEdits:[pin]});
  assert.equal(engine.calls,originalCalls,'changing looks reuses the tracking pass');
  assert.equal(edited.frames[0][0].look,'opening look');
  for (const i of [2,3,6,7]) {
    assert.equal(edited.frames[i][0].look,'arrival look');
    assert.equal(edited.frames[i][0].intensity,.34);
  }
  assert.equal(edited.frames[4][0].look,'new arrival');

  const movie=timeline(frames.flatMap(image=>[image,image]));
  const exportResult=await engine.render(movie,subjects,{wearerStyles,wearerSource:preview},true);
  const [movieArrival]=engine.facesAt(movie,4);
  assert.notEqual(movieArrival.wearerId,arrival.wearerId,'the output timeline has different tracker identities');
  assert.equal(exportResult.frames[4][0].look,'arrival look');
  assert.equal(exportResult.frames[8][0].look,'new arrival');
});

test('a manually added face can save a look and intensity with its placement',async()=>{
  const engine=createRenderer();
  const source=timeline([frame(20,[alice]),frame(20,[alice])]);
  const momentEdits=[{frameIndex:1,guideAnchors:bob.anchors,anchors:bob.anchors,look:'hand painted',intensity:45}];
  const {frames}=await engine.render(source,[subject(alice.anchors)],{momentEdits});
  assert.ok(frames[1].some(face=>face.look==='hand painted' && face.intensity===.45));
});

test('a detector reuse of the selected subject slot does not carry a saved palette across a cut',async()=>{
  const engine=createRenderer();
  const source=timeline([frame(20,[alice]),frame(220,[alice]),frame(220,[alice])]);
  const subjects=[subject(alice.anchors)];
  await engine.trackedWearers(source,subjects,true,new AbortController().signal);
  const [poster]=engine.facesAt(source,0);
  const [later]=engine.facesAt(source,1);
  assert.equal(poster.slot,later.slot);
  assert.equal(poster.wearerId,'subject:0');
  assert.notEqual(later.wearerId,poster.wearerId);

  const {frames}=await engine.render(source,subjects,{wearerStyles:{'subject:0':{look:'edited poster'}}});
  assert.equal(frames[0][0].look,'edited poster');
  assert.equal(frames[1][0].look,'poster look');
});

test('a face stays selectable as the same wearer when another part of the shot changes',async()=>{
  const engine=createRenderer();
  const before=frame(20,[alice]), after=frame(220,[alice,bob]);
  for (let y=0;y<height;y++) {
    const row=y*width*4;
    after.data.set(before.data.subarray(row,row+width*2),row);
  }
  const source=timeline([before,after,after]);
  const subjects=[subject(alice.anchors)];
  const list=await engine.trackedWearers(source,subjects,true,new AbortController().signal);
  assert.equal(list.length,2);
  const registration=engine.facesAt(source,0)[0];
  const [staying,joining]=engine.facesAt(source,1);
  assert.equal(staying.wearerId,registration.wearerId);
  assert.notEqual(joining.wearerId,registration.wearerId);
});


test('a profile paints only supported features and restores both eyes when the wearer turns',async () => {
  const engine = createRenderer();
  const profile = {...alice,profile:true,leftEyeOpacity:0,rightEyeOpacity:1,noseOpacity:0,mouthOpacity:0,profileSpan:24,profileCheek:{x:37,y:36}};
  const source = timeline([frame(20,[profile]),frame(20,[profile]),frame(20,[{...alice,mesh:[{x:30,y:24,z:0}]}])]);
  const subjects = [subject(alice.anchors,profile)];
  const {frames} = await engine.render(source,subjects);
  assert.deepEqual(frames.map(f => f[0].eyes),[[0,1],[0,1],[1,1]]);
  assert.deepEqual(frames.map(f => f[0].nose),[0,0,1]);
  assert.deepEqual(frames.map(f => f[0].mouth),[0,0,1]);
  assert.equal(frames[1][0].profileSpan,24);
  assert.equal(frames[1][0].geometry.sparse,true);
  assert.equal(frames[1][0].profileCheek.x,profile.profileCheek.x);
  assert.equal(frames[1][0].profileCheek.y,profile.profileCheek.y);
  assert.equal(frames[2][0].profile,false);
  const calls = engine.calls;
  assert.deepEqual((await engine.render(source,subjects)).frames,frames);
  assert.equal(engine.calls,calls);
});

test('a profile confirmed on the poster and next frame paints earlier visible features only in that shot',async()=>{
  const outline=Array.from({length:478},()=>({x:49,y:29,z:0}));
  const person=x=>({...alice,anchors:anchors(x,27,13),speckled:true,mesh:outline,profile:true,profileSpan:21,
    leftEyeOpacity:0,rightEyeOpacity:1,noseOpacity:1,mouthOpacity:1});
  const people=[49,50,51,53,55].map(person), inputs=people.map(p=>frame(25,[p]));
  for (let i=0;i<3;i++) inputs[i].people=[];
  inputs[0]=frame(225,[people[0]]);
  inputs[0].people=[];
  const source=timeline(inputs,{fitFrameIndex:3,fitPoster:inputs[3]});
  const poster=subject(people[3].anchors,{...people[3],geometry:people[3]});
  const {frames}=await createRenderer().render(source,[poster]);
  assert.deepEqual(frames.map(f=>f.length),[0,1,1,1,1]);
  for (const i of [1,2]) {
    assert.deepEqual(frames[i][0].eyes,[0,1]);
    assert.ok(Math.abs(frames[i][0].points.nose.x-people[i].anchors.nose.x)<1);
  }
  const manual=await createRenderer().render(source,[{...poster,manuallyPlaced:true}]);
  assert.deepEqual(manual.frames.slice(0,3).map(f=>f.length),[0,0,0]);
});

test('isolated sparse frontal readings keep the established visible eye',async () => {
  const engine = createRenderer();
  const profile = {...alice,profile:true,leftEyeOpacity:0,rightEyeOpacity:1,noseOpacity:0,mouthOpacity:0};
  const frames = [profile,profile,alice,profile,alice,alice,alice].map(person => frame(20,[person]));
  const source = timeline(frames);
  const result = await engine.render(source,[subject(alice.anchors,profile)]);
  assert.deepEqual(result.frames.map(f => f[0].eyes),[[0,1],[0,1],[0,1],[0,1],[0,1],[0,1],[1,1]]);
});

test('corrections travel both ways and interpolate only on the matching wearer', async () => {
  const engine = createRenderer();
  const frames = [[alice],[alice,bob],[aliceMoving,bob],[aliceMoving,bob],[aliceMoving,bob],[aliceMoving,bob]];
  const source = timeline(frames.map((people,i) => frame(i === 5 ? 200 : 20,people)));
  const moved = (person,dy) => ({...person.anchors,mouth:{...person.anchors.mouth,y:person.anchors.mouth.y+dy}});
  const edit = (person,frameIndex,dy) => ({frameIndex,guideAnchors:person.anchors,anchors:moved(person,dy)});
  const edits = [edit(bob,1,2),{...edit(aliceMoving,2,4),subjectIndex:0},edit(bob,3,-1)];
  assert.equal(engine.facesAt(source,0),null);
  const subjectFaces = [subject(alice.anchors)];
  const base = await engine.render(source,subjectFaces);
  const cached = engine.calls;
  const result = await engine.render(source,subjectFaces,{momentEdits:edits});
  assert.equal(engine.calls,cached);
  const displacement = (i,look) => {
    const find = render => render.frames[i].find(f => f.look === look);
    return find(result).points.mouth.y-find(base).points.mouth.y;
  };
  assert.deepEqual(result.frames.map(f => f.length),base.frames.map(f => f.length));
  assert.deepEqual([0,1,2,3,4,5].map(i=>displacement(i,'poster look')),[4,4,4,4,4,0]);
  assert.deepEqual([1,2,3,4,5].map(i=>displacement(i,'new arrival')),[2,.5,-1,-1,0]);
  const records = [...engine.facesAt(source,2)];
  assert.equal(records.find(f=>f.slot === 0).subjectIndex,0);
  assert.equal(records.find(f=>f.slot === 1).subjectIndex,undefined);
  assert.equal(engine.placementsAt(source,4).length,2);
  assert.equal(engine.placementsAt(source,5).length,0);
});

test('a manually added drawing follows texture, disappears at the cut, and stays off in Before', async () => {
  const engine = createRenderer();
  const frames = [frame(20,[alice]),frame(20,[alice,bob]),frame(20,[alice,bob]),frame(210)];
  // Pixels remain, but no detector has ever returned Bob.
  frames[1].people = [alice];
  frames[2].people = [alice];
  const source = timeline(frames);
  const edit = {frameIndex:2,added:true,guideAnchors:bob.anchors,anchors:bob.anchors};
  const config = {momentEdits:[edit]};
  const result = await engine.render(source,[subject(alice.anchors)],config);
  assert.deepEqual(result.frames.map(frame=>frame.length),[1,2,2,0]);
  assert.equal(result.frames[2].find(f=>f.look==='new arrival').points.nose.x,bob.anchors.nose.x);
  const before = await engine.render(source,[],config);
  assert.deepEqual(before.frames.map(frame=>frame.length),[0,0,0,0]);
});

test('steady short frames reuse geometry, but immediately scan a newly changed region', async () => {
  const engine = createRenderer();
  const inputs = [frame(20,[alice]),frame(20,[alice]),frame(20,[alice]),frame(20,[alice,bob])];
  const source = timeline(inputs);
  source.frames = async function* () {
    for (const [index,canvas] of inputs.entries()) yield {index,canvas,delay:50};
  };
  const result = await engine.render(source,[subject(alice.anchors)]);
  assert.ok(engine.calls < inputs.length);
  assert.deepEqual(result.frames.map(frame=>frame.length),[1,1,1,2]);
});

test('a verified camera zoom carries the edit until the picture actually changes', async () => {
  const engine = createRenderer(), center = 64;
  function zoom(scale, cut = false) {
    const wearer = {anchors:anchors(center,32,18*scale),texture:0};
    const image = frame(20,[wearer]);
    for (let y=0; y<height; y++) for (let x=0; x<width; x++) {
      const dx = (x-center)/scale, dy = (y-32)/scale;
      const sample = Math.round(121+65*Math.sin(dx*.32+dy*.81)+52*Math.cos(dx*.55-dy*.35));
      const i = 4*(y*width+x);
      image.data[i] = image.data[i+1] = image.data[i+2] = cut ? 255-sample : sample;
    }
    return image;
  }
  const inputs = [zoom(1),zoom(1),zoom(1.38),zoom(1.38,true)];
  const source = timeline(inputs);
  const guide = inputs[1].people[0].anchors;
  const edit = {frameIndex:1,guideAnchors:guide,anchors:{...guide,mouth:{x:guide.mouth.x,y:guide.mouth.y+2}}};
  const {frames} = await engine.render(source,[subject(guide)],{momentEdits:[edit]});
  assert.equal(engine.placementsAt(source,0).length,1);
  assert.equal(engine.placementsAt(source,1).length,1);
  assert.equal(engine.placementsAt(source,2).length,1);
  assert.equal(engine.placementsAt(source,3).length,0);
  assert.ok(Math.abs(frames[2][0].points.mouth.y - inputs[2].people[0].anchors.mouth.y-2*1.38)<1e-6);
});

test('a lost partial track cannot steal the continuing face when its texture reappears', async () => {
  const engine = createRenderer();
  const person = x => ({anchors:anchors(x,24,14),speckled:true});
  const continuing = person(32);
  const lost = {...person(49),profile:true,leftEyeOpacity:1,rightEyeOpacity:0,noseOpacity:1,mouthOpacity:1};
  const frames = [frame(20,[continuing,lost]),frame(20,[person(37)]),frame(20,[person(42)])];
  // Last frame has pixels for one face and no detections. Both old patch
  // templates match it because the two drawn people had the same texture.
  frames[2].people = [];
  const result = await engine.render(timeline(frames),[subject(continuing.anchors)]);
  assert.deepEqual(result.frames.map(people=>people.length),[2,1,1]);
  assert.equal(result.frames[2][0].look,'poster look');
});

test('pinning two fits preserves their points and sizes and shows the correction on a returning shot', async () => {
  const engine = createRenderer();
  const seen = frame(24,[alice]);
  const source = timeline([seen,seen,seen,seen,seen,frame(225),seen]);
  const s = [subject(alice.anchors)];
  const pin = (frameIndex, dy, mouthSize) => ({
    frameIndex, editId:frameIndex+1, subjectIndex:0,
    guideAnchors:alice.anchors,
    anchors:{...alice.anchors,mouth:{x:alice.anchors.mouth.x,y:alice.anchors.mouth.y+dy}},
    baseSizes:{mouth:1}, adjustments:{mouth:mouthSize}
  });
  const a=pin(1,3,1.5), b=pin(3,-2,.7);
  const saved=JSON.stringify([a,b]);
  const one=await engine.render(source,s,{momentEdits:[a]});
  for (const i of [0,1,2,3,4,6]) {
    assert.equal(one.frames[i][0].mouthSize,1.5,'size from a single correction on frame '+i);
    assert.equal(one.frames[i][0].points.mouth.y,a.anchors.mouth.y);
  }
  const two=await engine.render(source,s,{momentEdits:[b,a]});
  assert.deepEqual(two.frames[1],one.frames[1],'the first manually edited frame stays identical');
  assert.equal(two.frames[3][0].points.mouth.y,b.anchors.mouth.y);
  assert.equal(two.frames[3][0].mouthSize,.7);
  assert.ok(two.frames[2][0].mouthSize>.7 && two.frames[2][0].mouthSize<1.5);
  assert.equal(two.frames[5].length,0,'no paint on the blank cut');
  assert.equal(JSON.stringify([a,b]),saved,'rendering cannot mutate the stored observations');
});

test('feature angles keep exact pins and blend across the short turn only on their wearer', async () => {
  const engine=createRenderer(), shot=frame(30,[alice,bob]);
  const source=timeline([shot,shot,shot,shot,shot,frame(220)]);
  const faces=[subject(alice.anchors),subject(bob.anchors,{look:'other'})];
  const pin={subjectIndex:0,slot:0,guideAnchors:alice.anchors,anchors:alice.anchors};
  const a={...pin,frameIndex:1,editId:1,featureTransforms:{leftEye:{rotation:170,skew:-30},nose:{skew:16}}};
  const b={...pin,frameIndex:3,editId:2,featureTransforms:{leftEye:{rotation:-170,skew:30}}};
  for (const video of [false,true]) {
    const {frames}=await engine.render(source,faces,{momentEdits:[a,b]},video);
    const part=i=>frames[i].find(f=>f.look==='poster look').transforms;
    assert.deepEqual(part(1),a.featureTransforms);
    assert.deepEqual(part(3),b.featureTransforms);
    assert.ok(Math.abs(part(2).leftEye.rotation)>170);
    assert.ok(Math.abs(part(2).leftEye.skew)<30);
    assert.ok(part(2).nose.skew>0 && part(2).nose.skew<16);
    assert.ok(!part(2).mouth && !part(2).rightEye);
    assert.ok(frames.slice(0,5).every(row=>!row.find(f=>f.look==='other').transforms));
    assert.equal(frames[5].length,0);
  }
});

test('a verified return carries the fit across similar poses in the whole returning shot', async () => {
  const engine=createRenderer();
  const shot=[20,30,40,50].map(background => frame(background,[alice]));
  const lookalike={...alice,anchors:bob.anchors};
  const source=timeline([...shot,frame(220),...shot,frame(220),frame(20,[alice,lookalike])]);
  const pin={frameIndex:0,subjectIndex:0,guideAnchors:alice.anchors,anchors:alice.anchors,
    adjustments:{nose:1.4}};
  const {frames}=await engine.render(source,[subject(alice.anchors)],{momentEdits:[pin]});
  for (const i of [0,1,2,3,5,6,7,8]) assert.equal(frames[i][0].noseSize,1.4,'continuous frame '+i);
  for (const i of [4,9]) assert.equal(frames[i].length,0);
  assert.ok(frames[10].every(face=>face.noseSize!==1.4),'ambiguous lookalikes get no propagated fit');
});

test('an exact pin keeps its geometry and visible paint when a new export measures the face differently', async () => {
  const renderer = createRenderer();
  const source = timeline([frame(20,[alice]),frame(20,[alice]),frame(20,[alice])]);
  const sideGuide = {...alice.anchors, rightEye:alice.anchors.leftEye};
  const savedFace = {inferred:true,profile:true};
  const pin = {frameIndex:1, guideAnchors:sideGuide, subjectIndex:0,
    anchors:{...sideGuide, mouth:{x:35,y:33},nose:{x:33,y:32}},
    profile:true,leftEyeOpacity:1,rightEyeOpacity:0,noseOpacity:1,mouthOpacity:0,geometry:savedFace};
  const {frames} = await renderer.render(source,[subject(alice.anchors)],{momentEdits:[pin]});
  const fixed = frames[1][0];
  assert.deepEqual(fixed.points,pin.anchors);
  assert.deepEqual(fixed.eyes,[1,0]);
  assert.equal(fixed.mouth,0);
  assert.equal(fixed.geometry,savedFace);
  assert.deepEqual(frames[2][0].eyes,[1,1]);
});

test('a hidden feature follows this wearer and a newer show pin restores it', async () => {
  const engine=createRenderer(), shot=frame(20,[alice,bob]);
  const source=timeline(Array(7).fill(shot)), faces=[subject(alice.anchors)];
  const hide={frameIndex:1,slot:1,guideAnchors:bob.anchors,anchors:bob.anchors,hiddenFeatures:{rightEye:true,mouth:true,cheeks:true}};
  const show={...hide,frameIndex:5,hiddenFeatures:{}};
  const expected=[0,1,2].map(()=>['cheeks','mouth','rightEye']);
  const seen=JSON.stringify([hide,show]);
  for (const movie of [false,true]) {
    const {frames}=await engine.render(source,faces,{momentEdits:[show,hide]},movie);
    const bobMasks=frames.map(f=>f.find(face=>face.look==='new arrival').hidden);
    assert.deepEqual(bobMasks.slice(0,3),expected);
    assert.deepEqual(bobMasks.slice(4),[[],[],[]]);
    assert.ok(frames.every(f=>f.find(face=>face.look==='poster look').hidden.length===0));
  }
  assert.equal(JSON.stringify([hide,show]),seen);
});

test('a feature hidden in a profile comes back in a frontal view including on independent export tracks', async () => {
  const engine=createRenderer();
  const profile={...alice,profile:true,leftEyeOpacity:1,rightEyeOpacity:0,noseOpacity:1,mouthOpacity:1};
  const frontal={...alice,mesh:[{x:30,y:24,z:0}]};
  const source=timeline([profile,profile,frontal].map(p=>frame(20,[p])));
  const hide={frameIndex:0,slot:0,guideAnchors:alice.anchors,anchors:alice.anchors,
    profile:true,leftEyeOpacity:1,rightEyeOpacity:0,hiddenFeatures:{rightEye:true}};
  const {frames}=await engine.render(source,[subject(alice.anchors,profile)],{momentEdits:[hide]});
  assert.deepEqual(frames.map(f=>f[0].hidden),[['rightEye'],['rightEye'],[]]);
  const remeasured=timeline([alice,alice,alice].map(p=>frame(20,[p])));
  const movie=await engine.render(remeasured,[subject(alice.anchors)],{momentEdits:[hide]},true);
  assert.deepEqual(movie.frames.map(f=>f[0].hidden),[['rightEye'],[],[]]);
});

test('removing a detection keeps its corrections for undo and keeps the other wearer painted', async () => {
  const engine=createRenderer(), profile={...alice,profile:true,leftEyeOpacity:1,rightEyeOpacity:0};
  const shot=frame(20,[alice,bob]), otherScene=frame(190,[{...alice,texture:4},bob]);
  const source=timeline([shot,shot,frame(20,[profile,bob]),frame(240),shot,otherScene]);
  const faces=[subject(alice.anchors)];
  const pin={frameIndex:1,editId:12,slot:0,subjectIndex:0,guideAnchors:alice.anchors,anchors:alice.anchors,
    adjustments:{nose:1.4},hiddenFeatures:{mouth:true}};
  const remove={...pin,editId:13,removed:true};
  const keep={frameIndex:0,editId:14,slot:1,guideAnchors:bob.anchors,anchors:bob.anchors,adjustments:{nose:.7}};
  for (const momentEdits of [[pin,remove,keep],[remove,keep,pin]]) {
    const {frames,counts}=await engine.render(source,faces,{momentEdits});
    for (const i of [0,1,2,4]) {
      assert.equal(frames[i].length,1,'one wearer on frame '+i);
      assert.equal(frames[i][0].points.nose.x,bob.anchors.nose.x);
      const removal=engine.placementsAt(source,i).find(p=>p.edit.removed);
      assert.equal(removal.edit.editId,13);
      assert.equal(removal.exact,i===1);
      if (i===1) assert.equal(removal.shadowedEditId,12);
    }
    assert.equal(frames[0][0].noseSize,.7);
    assert.equal(frames[3].length,0);
    assert.equal(frames[5].length,2,'a new person at the same coordinates after a cut stays painted');
    assert.deepEqual(counts,[1,2]);
  }
  const undo=await engine.render(source,faces,{momentEdits:[pin,keep]});
  assert.equal(undo.frames[1].find(f=>f.look==='poster look').noseSize,1.4);
  assert.deepEqual(undo.frames[1].find(f=>f.look==='poster look').hidden,['mouth']);
});

test('removing the only detection allows an empty picture and a different face can still appear', async () => {
  const engine=createRenderer();
  const source=timeline([frame(20,[alice]),frame(20,[alice]),frame(200),frame(200,[bob])]);
  const remove={frameIndex:0,guideAnchors:alice.anchors,anchors:alice.anchors,removed:true};
  const result=await engine.render(source,[subject(alice.anchors)],{momentEdits:[remove]});
  assert.deepEqual(result.frames.map(f=>f.length),[0,0,0,1]);
  assert.deepEqual(result.counts,[1]);
});

test('a shallow turn in a four-point illustration can uncover one eye while keeping other edits', async () => {
  const engine=createRenderer();
  const guide={...alice.anchors,nose:{...alice.anchors.nose,x:alice.anchors.nose.x+2}};
  const turned={...alice,anchors:guide};
  const source=timeline([turned,turned,alice].map(p=>frame(20,[p])));
  const pin={frameIndex:0,guideAnchors:guide,anchors:guide,hiddenFeatures:{leftEye:true,cheeks:true}};
  const {frames}=await engine.render(source,[subject(guide)],{momentEdits:[pin]});
  assert.deepEqual(frames.map(f=>f[0].hidden),[['cheeks','leftEye'],['cheeks','leftEye'],['cheeks']]);
});

test('removal follows the verified eye even after the rest of the track leaves the picture', async () => {
  const engine=createRenderer();
  const heads=[35,32,27,23,19,15,11,7,3,-1,-5,-7,-8].map(x=>({anchors:anchors(x,29,18),speckled:true}));
  const inputs=heads.map((head,i)=>{
    const image=frame(20,[head,bob]);
    if (i>4) image.people=[bob];
    return image;
  });
  const source=timeline(inputs), faces=[subject(heads[0].anchors)];
  const pin={frameIndex:2,slot:0,guideAnchors:heads[2].anchors,anchors:heads[2].anchors,removed:true};
  const initial=await engine.render(source,faces);
  assert.equal(initial.frames.at(-1).length,2,'the eye is still tracked at the edge');
  const removed=await engine.render(source,faces,{momentEdits:[pin]});
  for (const rows of removed.frames) assert.deepEqual(rows.map(f=>f.points.nose.x),[bob.anchors.nose.x]);
});

test('removing a manually added face also covers tracked copies and undo keeps its original placement', async () => {
  const engine=createRenderer(), inputs=[0,1,2,3].map(()=>frame(20,[alice,bob]));
  // The detector only sees Bob later. Before then his added pin creates the track.
  inputs[0].people=inputs[1].people=[alice];
  const source=timeline(inputs,{fitFrameIndex:2}), faces=[subject(alice.anchors)];
  const pin={frameIndex:1,editId:30,added:true,guideAnchors:bob.anchors,anchors:bob.anchors};
  const removed={...pin,editId:31,removed:true};
  const moments=[pin,removed];
  const {frames}=await engine.render(source,faces,{momentEdits:moments});
  assert.deepEqual(frames.map(f=>f.length),[1,1,1,1]);
  assert.ok(frames.every(f=>f[0].points.nose.x===alice.anchors.nose.x));
  const preview=await engine.previewEdits(source,1,moments,faces,true,new AbortController().signal);
  assert.equal(preview.placements.find(p=>p.edit.removed).shadowedEditId,30);
  assert.ok(preview.posterPlacements.some(p=>p.slot>=0 && p.edit.editId===31),'later detector record belongs to the removed face');
  const undo=await engine.render(source,faces,{momentEdits:[pin]});
  assert.equal(undo.frames[1].length,2);
  assert.deepEqual(undo.frames[1].find(f=>f.look==='new arrival').points,bob.anchors);
});


test('a wrong first angle that gets a fresh slot still belongs to the same wearer', async () => {
  const engine=createRenderer();
  const entrant={...bob,speckled:true};
  const wrong={...entrant,anchors:{
    leftEye:{x:89,y:35},rightEye:{x:89,y:23},nose:{x:85,y:28},mouth:{x:84,y:36}
  }};
  const inputs=[frame(20),frame(20,[alice]),...Array.from({length:4},()=>frame(20,[alice,entrant])),frame(180)];
  inputs[2].people=[alice,wrong];
  const source=timeline(inputs,{fitFrameIndex:3});
  const faces=[subject(alice.anchors,{look:'whiteface'}),subject(bob.anchors,{look:'auguste'})];
  const colored=await engine.render(source,faces);
  for (const index of [2,3,4]) {
    assert.equal(colored.frames[index].find(f=>f.points.nose.x>50).look,'auguste');
    assert.equal(engine.facesAt(source,index).find(p=>p.anchors.nose.x>50).subjectIndex,1);
  }
  const pin={frameIndex:4,slot:1,subjectIndex:1,guideAnchors:bob.anchors,anchors:bob.anchors,removed:true};
  const hidden=await engine.render(source,faces,{momentEdits:[pin]});
  assert.deepEqual(hidden.frames.map(f=>f.length),[0,1,1,1,1,1,0]);
  assert.ok(hidden.frames.flat().every(f=>f.points.nose.x<50));
});

test('a sparse drawn face can recover a broken lip contour from current pixels without carrying it over a cut',async () => {
  const oldContour=[[{x:-.4,y:0},{x:0,y:.1},{x:.4,y:0}]];
  const freshContour=[[{x:-.5,y:0},{x:0,y:.18},{x:.5,y:0}]];
  const illustrated={...alice,inkLips:oldContour}, other={...bob, anchors:anchors(158)};
  const frames=[frame(18,[illustrated,other],224),frame(18,[aliceMoving,other],224),
    frame(240,[aliceMoving,other],224)];
  const detailed=[];
  const engine=createRenderer((canvas,hints,resolution)=>{
    if (resolution!==320) return hints;
    detailed.push(canvas);
    return hints.map(f=>f===aliceMoving ? {...f,inkLips:freshContour} : f);
  });
  const result=await engine.render(timeline(frames,{width:224}),[subject(alice.anchors),subject(other.anchors)]);
  assert.deepEqual(detailed,[frames[1]],'a single retry is sufficient for the frame');
  const mouthAt=(frame,x)=>frame.find(draw=>Math.abs(draw.points.nose.x-x)<1)?.inkLips;
  assert.deepEqual(mouthAt(result.frames[0],30),oldContour);
  assert.deepEqual(mouthAt(result.frames[1],35),freshContour);
  assert.equal(mouthAt(result.frames[1],158),undefined);
  assert.equal(mouthAt(result.frames[2],35),undefined);
});

test('entry recovery follows only the inward eye across either crop edge and stops at a cut', async () => {
  for (const fromRight of [true,false]) {
    const engine=createRenderer(), key=fromRight ? 'leftEye' : 'rightEye';
    const other=fromRight ? alice : bob;
    const centers=[123,123,121,118,115,113,111,109];
    const heads=centers.map(x=>({anchors:anchors(fromRight ? x : width-x,32,18),speckled:true}));
    const inputs=heads.map((person,i)=>{
      const image=frame(i===0 ? 220 : 20,[other,person]);
      if (i<5) image.people=[other];
      return image;
    });
    const source=timeline(inputs), subjects=[subject(other.anchors)];
    const output=await engine.render(source,subjects);
    assert.equal(output.frames[0].length,1,'a cut blocks a visually similar eye');
    for (const i of [1,2,3,4]) {
      const rows=output.frames[i];
      assert.equal(rows.length,2,'recover the entering person on frame '+i);
      const part=rows.find(f=>f.look==='new arrival');
      assert.deepEqual(part.eyes,fromRight ? [1,0] : [0,1]);
      assert.equal(part.nose,0);
      assert.equal(part.mouth,0);
      assert.equal(part.geometry?.mesh,undefined);
      assert.ok(Math.hypot(part.points[key].x-heads[i].anchors[key].x,
        part.points[key].y-heads[i].anchors[key].y)<1.3,'pupil stays on its own texture');
      assert.equal(rows.find(f=>f.look==='poster look').mouth,1);
    }
    const calls=engine.calls, slot=engine.facesAt(source,5).find(person=>person.subjectIndex==null).slot;
    const pin={frameIndex:5,slot,guideAnchors:heads[5].anchors,anchors:heads[5].anchors};
    const hidden=await engine.render(source,subjects,{momentEdits:[{...pin,hiddenFeatures:{[key]:true}}]});
    for (const i of [1,2,3,4]) assert.ok(hidden.frames[i].find(f=>f.look==='new arrival').hidden.includes(key));
    const removed=await engine.render(source,subjects,{momentEdits:[{...pin,removed:true}]},true);
    assert.ok(removed.frames.every(row=>row.length===1 && row[0].look==='poster look'));
    assert.equal(calls,engine.calls,'render and edit replay share the original detection pass');
    const restored=await engine.render(source,subjects);
    assert.deepEqual(restored.frames,output.frames);
  }
});


test('an unassigned partial close-up can keep a palette without inheriting the previous wearer’s fit',async () => {
  const engine=createRenderer();
  const unseen={anchors:anchors(62,33,23),speckled:true,noseOpacity:0,mouthOpacity:0};
  const source=timeline([frame(20,[alice,bob]),frame(20,[bob]),frame(20,[bob]),frame(200,[unseen])]);
  const faces=[subject(alice.anchors,{look:'whiteface'}),subject(bob.anchors,{look:'auguste',hiddenFeatures:{leftEye:true},adjustments:{nose:.75}})];
  const styleAt=async (options={})=>(await engine.render(source,faces,options)).frames.at(-1)[0];
  const close=await styleAt();
  assert.equal(close.look,'auguste');
  assert.equal(close.nose,0);
  assert.equal(close.hidden.length,0);
  assert.deepEqual(close.points,unseen.anchors);
  const [record]=engine.facesAt(source,3);
  assert.equal(record.subjectIndex,undefined);
  assert.equal(record.lookSource,1);
  const pin={frameIndex:3,slot:record.slot,guideAnchors:unseen.anchors,anchors:unseen.anchors,look:'pinned'};
  assert.equal((await styleAt({momentEdits:[pin]})).look,'pinned');

  const full={...unseen,noseOpacity:1,mouthOpacity:1};
  const other=timeline([frame(20,[alice,bob]),frame(20,[bob]),frame(200,[full])]);
  assert.equal((await engine.render(other,faces)).frames[2][0].look,'new arrival');
});

test('cold scrubbing finds a forthcoming eye with bounded look-ahead and can resume a canceled scan', async () => {
  const engine=createRenderer(), controller=new AbortController();
  const inputs=Array.from({length:32},(_,i)=>{
    const person={anchors:anchors(125-Math.min(i,6)*2,32,18),speckled:true};
    const image=frame(20,[alice,person]);
    if (i<5) image.people=[alice];
    return image;
  });
  const source=timeline(inputs), subjects=[subject(alice.anchors)];
  const iterate=source.frames;
  let reads=0;
  source.frames=async function* (...args) {
    for await (const frame of iterate(...args)) { reads++; yield frame; }
  };
  const early=await engine.trackedFacesAt(source,2,subjects,true,controller.signal);
  assert.equal(early.length,2);
  assert.equal(early[1].noseOpacity,0);
  assert.ok(reads<inputs.length,'opening an early frame need not wait for the whole clip');
  const callCount=engine.calls;
  await assert.rejects(engine.render(source,subjects,{signal:controller.signal,onTracking(i) {
    if (i===18) controller.abort();
  }}),{name:'AbortError'});
  const {frames}=await engine.render(source,subjects);
  assert.equal(frames[2].length,2);
  assert.deepEqual(frames[2].find(f=>f.look==='new arrival').eyes,[1,0]);
  assert.ok(engine.calls-callCount<inputs.length,'resuming does not rerun previously measured frames');
});

test('a crop change uses only a current lip outline confirmed by two current pupils', async () => {
  const priorLip=[[{x:-.4,y:0},{x:0,y:.1},{x:.4,y:0}]];
  const currentLip=[[{x:-.5,y:0},{x:0,y:.15},{x:.5,y:0}]];
  const pupil={rx:.2,ry:.16}, eyes=[pupil,pupil];
  const before={...alice,inkLips:priorLip,inkEyes:eyes};
  const zoom={...aliceMoving,anchors:anchors(34,20,18)};
  const unrelated={...bob,anchors:anchors(158)};
  for (const corroborated of [true,false]) {
    const inputs=[frame(18,[before],224),frame(240,[zoom,unrelated],224),frame(18,[unrelated],224)];
    const retries=[];
    const engine=createRenderer((canvas,hints,resolution)=>{
      if (resolution!==384) return hints;
      retries.push(canvas);
      // A plausible colored region on the unrelated wearer is deliberately
      // returned as well. The previous shot supplies no reason to apply it.
      return hints.map(f=>({...f,inkLips:currentLip,inkEyes:corroborated ? eyes : [pupil,null]}));
    });
    const result=await engine.render(timeline(inputs,{width:224}),[subject(alice.anchors)]);
    assert.deepEqual(retries,[inputs[1]]);
    assert.deepEqual(result.frames[1].find(f=>f.points.nose.x===34).inkLips,corroborated ? currentLip : undefined);
    assert.equal(result.frames[1].find(f=>f.points.nose.x===158).inkLips,undefined);
    assert.equal(result.frames[2].some(f=>f.inkLips),false);
  }
});

test('an exiting wearer keeps only the visible eye through border jitter, on either side', async () => {
  for (const exitsLeft of [true,false]) {
    const engine=createRenderer(), other=exitsLeft ? bob : alice;
    const key=exitsLeft ? 'rightEye' : 'leftEye', side=exitsLeft ? 1 : -1;
    const positions=[34,28,22,17,13,9,5,2,-1,1,-2,-9,-13];
    const pupil={rx:4/24,ry:3/24};
    const people=positions.map(edgeX=>{
      const x=exitsLeft ? edgeX : width-1-edgeX;
      return {anchors:anchors(x-side*12,31,24),inkEyes:[pupil,pupil]};
    });
    function exposure(person, index, background=47) {
      const image=frame(background,[other]);
      const eye=person.anchors[key];
      for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
        const dx=(x-eye.x)*side, dy=y-eye.y;
        if (dx < -39 || dx > 14 || dy < -16 || dy > 23) continue;
        // Eye and surrounding brow move together, with face still in shot
        // after all eye pixels have left it. Mirror the entire patch.
        const hash=Math.sin(dx*17.21+dy*43.67)*12635.41;
        let value=135+47*(hash-Math.floor(hash));
        if ((dx/7)**2+(dy/4)**2<=1) value=233;
        if ((dx/4)**2+(dy/3)**2<=1) value=17;
        if (Math.abs(dy+7+Math.round(dx/5))<1.1 && Math.abs(dx)<8) value=59;
        const k=4*(y*width+x);
        image.data[k]=image.data[k+1]=image.data[k+2]=value;
      }
      image.people=index<=3 ? [other,person] : [other];
      return image;
    }
    const inputs=people.map((p,i)=>exposure(p,i));
    // A hard cut even with an identical eye at its previous position must
    // not extend a detection. The neighbor remains measured through the cut.
    const clipped=people[8];
    const cutInputs=[...inputs.slice(0,9),exposure(clipped,9,224)];
    const subjects=[subject(people[0].anchors),subject(other.anchors,{look:'neighbor'})];
    const source=timeline(inputs), {frames}=await engine.render(source,subjects);
    for (const i of [6,7,8,9,10]) {
      const eye=frames[i].find(f=>f.look==='poster look');
      assert.ok(eye,`missing ${key} at ${positions[i]}px from edge`);
      assert.deepEqual(eye.eyes,exitsLeft ? [0,1] : [1,0]);
      assert.equal(eye.mouth,0);
      assert.equal(eye.nose,0);
      assert.ok(Math.hypot(eye.points[key].x-people[i].anchors[key].x,eye.points[key].y-31)<1.6,
        `eye drifted at ${positions[i]}px from edge`);
    }
    assert.ok(frames.every(row=>row.some(f=>f.look==='neighbor' && f.mouth===1 && f.points.nose.x===other.anchors.nose.x)));
    for (const row of frames.slice(11)) assert.deepEqual(row.map(f=>f.look),['neighbor'],'no eye on hair past the boundary');
    const cut=await engine.render(timeline(cutInputs),subjects);
    assert.deepEqual(cut.frames.at(-1).map(f=>f.look),['neighbor']);
    const occluded=[...inputs];
    occluded[8]=frame(47,[other]);
    const briefGap=await engine.render(timeline(occluded),subjects);
    assert.deepEqual(briefGap.frames[8].map(f=>f.look),['neighbor'],'bare frame during occlusion');
    assert.deepEqual(briefGap.frames[9],frames[9],'reacquire the same eye after a brief occlusion');
    const unassigned={anchors:anchors(62,33,23),speckled:true,noseOpacity:0,mouthOpacity:0};
    const zoom=timeline([...inputs.slice(0,9),frame(224,[unassigned])]);
    const close=(await engine.render(zoom,subjects)).frames.at(-1);
    assert.equal(close.length,1);
    assert.equal(close[0].look,'neighbor','zoom retains the look of the remaining wearer');
    assert.equal(engine.facesAt(zoom,9)[0].subjectIndex,undefined,'color continuity does not assign an identity');
    const pin={frameIndex:2,slot:0,subjectIndex:0,guideAnchors:people[2].anchors,anchors:people[2].anchors};
    const hidden=await engine.render(source,subjects,{momentEdits:[{...pin,hiddenFeatures:{[key]:true}}]});
    for (const i of [6,7,8,9,10]) assert.ok(hidden.frames[i].find(f=>f.look==='poster look').hidden.includes(key));
    const removed=await engine.render(source,subjects,{momentEdits:[{...pin,removed:true}]},true);
    assert.ok(removed.frames.every(row=>row.length===1 && row[0].look==='neighbor'));
    assert.deepEqual((await engine.render(source,subjects)).frames,frames,'undo restores the same track');
  }
});

test('source motion removes a single detector jump while a moving ink lip stays registered',async()=>{
  const engine=createRenderer(), pupil={rx:.16,ry:.12};
  const subjects=[subject(anchors(50,25,22))];
  const poses=[50,52,54,59,63,61,65].map(x=>anchors(x,25,22));
  const inputs=poses.map((truth,i)=>{
    const measured=structuredClone(truth);
    if (i===3) {
      measured.leftEye.x+=3; measured.leftEye.y-=3;
      measured.nose.y+=4;
    }
    const image=frame(30,[{anchors:truth,speckled:true}]);
    const dx=measured.rightEye.x-measured.leftEye.x,dy=measured.rightEye.y-measured.leftEye.y;
    // All frames have the same mouth boundary in the subject's *moving* pixels.
    const ring=[[-3,0],[0,2],[3,0]].map(([x,y])=>({x:(x*dx+y*dy)/(dx*dx+dy*dy),y:(y*dx-x*dy)/(dx*dx+dy*dy)}));
    image.people=[{anchors:measured,inkEyes:[pupil,pupil],inkLips:[ring]}];
    return image;
  });
  const shot=timeline(inputs), drawing=(await engine.render(shot,subjects)).frames[3][0], a=drawing.points;
  assert.ok(Math.hypot(a.leftEye.x-poses[3].leftEye.x,a.leftEye.y-poses[3].leftEye.y)<1.3);
  assert.ok(Math.abs(a.nose.y-poses[3].nose.y)<1.5);
  const p=drawing.inkLips[0][0],dx=a.rightEye.x-a.leftEye.x,dy=a.rightEye.y-a.leftEye.y;
  assert.ok(Math.abs(dx*p.x-dy*p.y+3)<.00001 && Math.abs(dy*p.x+dx*p.y)<.00001,'same source contour');
  const edit=structuredClone(a);
  edit.nose.y+=6;
  const pinned=await engine.render(shot,subjects,{momentEdits:[{slot:0,frameIndex:3,anchors:edit,guideAnchors:a}]});
  assert.equal(pinned.frames[3][0].points.nose.y,edit.nose.y);
});

test('a single sparse fallback between two agreeing meshes retains the supported lip shape',async()=>{
  const engine=createRenderer(),poses=[46,48,52,54,57].map(x=>anchors(x,25,18));
  const mesh=Array.from({length:478},()=>({x:48,y:27,z:0}));
  const inputs=poses.map((truth,i)=>{
    const image=frame(i%2 ? 39 : 20,[{anchors:truth,speckled:true}]);
    const measured=structuredClone(truth);
    if (i===2) measured.mouth.y-=4;
    image.people=[i===2 ? {anchors:measured} : {anchors:measured,mesh}];
    return image;
  });
  const subjects=[subject(poses[0])], shot=timeline(inputs);
  const repaired=(await engine.render(shot,subjects)).frames[2][0];
  assert.ok(repaired.geometry.mesh,'the four-point fallback recovered the real surrounding mesh');
  assert.ok(Math.abs(repaired.points.mouth.y-poses[2].mouth.y)<1.5);
  const cut=frame(225,[{anchors:poses[3],mesh}]);
  const interrupted=timeline([inputs[0],inputs[1],inputs[2],cut]);
  const skipped=(await engine.render(interrupted,subjects)).frames[2][0];
  assert.ok(!skipped.geometry.mesh,'a hard cut must not contribute a mesh');
});

test('small ink pupil measurement changes settle while a closing eyelid keeps its own mask',async()=>{
  const engine=createRenderer(), guide=anchors(55,30,21);
  const inputs=Array.from({length:9},(_,i)=>{
    const a=anchors(55+i,30,21),image=frame(i%2 ? 39 : 20,[{anchors:a,speckled:true}]);
    const ry=i===6 ? .05 : i%2 ? .175 : .15;
    image.people=[{anchors:a,inkEyes:[{rx:.20,ry},{rx:.20,ry}],noseOpacity:0,mouthOpacity:0}];
    return image;
  });
  const out=await engine.render(timeline(inputs),[subject(guide)]);
  const height=i=>out.frames[i][0].geometry.inkEyes[1].ry;
  assert.ok(Math.abs(height(3)-height(4))<.013,'stationary aperture should not follow alternating fits');
  assert.ok(Math.abs(height(6)-.05)<.00001,'clear aperture change survives the filter');
});

test('a newly measured entrant borrows its traced lip only when both lip regions match',async()=>{
  const contour=[[{x:-.55,y:0},{x:0,y:-.16},{x:.55,y:.02},{x:0,y:.16}]];
  const eye={rx:.10,ry:.08};
  async function render(covered, inset=0) {
    const entrants=[125,121,117,113,109,105].map((x,i)=>({
      anchors:anchors(x-inset,28,18),speckled:true,...(i>=4 ? {inkLips:contour,inkEyes:[eye,eye]} : {})
    }));
    const inputs=entrants.map((person,i)=>{
      const image=frame(30,[alice,person]);
      if (i<2) image.people=[alice];
      const mouth=person.anchors.mouth;
      for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
        const dx=x-mouth.x,dy=y-Math.round(mouth.y);
        if (Math.abs(dx)>15 || Math.abs(dy)>9) continue;
        const noise=Math.sin(dx*12.83+dy*17.73)*10043;
        const occluded=covered && (i===3 || (i===1 && dx>=0));
        const value=occluded ? 63 : 25+(noise-Math.floor(noise))*195;
        image.data.fill(value,4*(y*width+x),4*(y*width+x)+3);
      }
      return image;
    });
    const result=await createRenderer().render(timeline(inputs),[subject(alice.anchors)]);
    return result.frames.map(row=>row.find(f=>f.look==='new arrival'));
  }
  const exposed=await render(false), covered=await render(true);
  assert.ok(exposed[3]?.inkLips,'the sparse measured face receives its confirmed outline');
  assert.ok(covered[3] && !covered[3].inkLips,'a new foreground surface blocks outline transfer');
  for (const i of [0,1]) assert.ok(!exposed[i]?.inkLips,'the eye-only entrance stays eye-only');
  const entering=await render(false,5), halfCovered=await render(true,5);
  assert.ok(entering[1]?.inkLips && entering[1].mouth>0,'two visible sides confirm lips before a full-face detection');
  assert.equal(entering[1].nose,0);
  assert.deepEqual(entering[1].eyes,[1,0]);
  assert.ok(!halfCovered[1]?.inkLips,'one visible corner cannot transfer the full lip');
});

test('a cropped nose follows its verified texture despite conflicting fits on either side of the poster',async()=>{
  const centers=[124,120,116,112,108,104,100,96,92,88];
  const eye={rx:.12,ry:.09};
  const inputs=centers.map((x,i)=>{
    const a=anchors(x,31,20), image=frame(28,[alice,{anchors:a,speckled:true}]);
    const guess=structuredClone(a);
    if (i===3) guess.nose.x+=5;
    if (i>=5) guess.nose.x-=5;
    image.people=i<3 ? [alice] : [alice,{anchors:guess,...(i>=4 ? {inkEyes:[eye,eye]} : {})}];
    return image;
  });
  const poster=anchors(centers[4],31,20);
  const faces=[subject(alice.anchors),subject(poster,{look:'second',inkEyes:[eye,eye]})];
  const source=timeline(inputs,{fitFrameIndex:4}), engine=createRenderer();
  const out=await engine.render(source,faces);
  for (const i of [3,4,5,6,7,8,9]) {
    const p=out.frames[i].find(f=>f.look==='second');
    assert.ok(p && Math.abs(p.points.nose.x-centers[i])<1.5,'nose stays on the same source pixels at '+i);
    assert.equal(p.points.nose.x,engine.facesAt(source,i).find(f=>f.subjectIndex===1).anchors.nose.x);
  }
  assert.deepEqual(out.frames[4].find(f=>f.look==='second').points.nose,poster.nose);
  const moved=structuredClone(poster);
  moved.nose.y-=4;
  const edited=await engine.render(source,faces,{momentEdits:[{slot:1,subjectIndex:1,frameIndex:4,guideAnchors:poster,anchors:moved}]});
  assert.deepEqual(edited.frames[4].find(f=>f.look==='second').points.nose,moved.nose);
  const changed=inputs.map((image,i)=>{
    if (i<8) return image;
    const cut=frame(209,[alice,...image.people.slice(1).map(p=>({...p,speckled:true}))]);
    cut.people=image.people;
    return cut;
  });
  const next=(await createRenderer().render(timeline(changed,{fitFrameIndex:4}),faces)).frames[8];
  const distinct=next.find(f=>f.points.nose.x>50);
  assert.ok(distinct && Math.abs(distinct.points.nose.x-(centers[8]-5))<1.5,'a new shot keeps its own nose');
});


test('a measured profile follows separate eye, nose and lip patches through detection gaps',async()=>{
  const engine=createRenderer(), measured=anchors(44,25,8);
  measured.nose={x:34,y:37};
  measured.mouth={x:42,y:49};
  const mesh=Array.from({length:478},()=>({x:43,y:37,z:0}));
  const profile={anchors:measured,mesh,profile:true,profileSpan:24,leftEyeOpacity:0,rightEyeOpacity:1,noseOpacity:1,mouthOpacity:1};
  function sample(shift, measuredFace, coverMouth=false, noseBeyondSurface=false) {
    const moved=Object.fromEntries(Object.entries(measured).map(([key,p])=>[key,{x:p.x+shift,y:p.y}]));
    const image=frame(42);
    image.people=measuredFace ? [{...profile,anchors:moved}] : [];
    for (let y=11;y<=61;y++) for (let x=20+shift;x<=66+shift;x++) {
      const q=x-shift;
      if (coverMouth && Math.hypot(q-measured.mouth.x,y-measured.mouth.y)<13) continue;
      if (noseBeyondSurface && q<37 && y>=31 && y<=44) continue;
      const sample=Math.sin(q*13.7+y*71.9)*15271;
      image.data.fill(24+205*(sample-Math.floor(sample)),4*(y*width+x),4*(y*width+x)+3);
    }
    return image;
  }
  const clip=timeline([sample(0,true),sample(3,true),sample(6,false),sample(9,false,true),frame(225)]);
  const result=await engine.render(clip,[subject(measured)],{discoverFaces:false});
  const visible=result.frames[2][0];
  assert.deepEqual(Array.from(visible.eyes),[0,1]);
  assert.equal(visible.nose,1);
  assert.equal(visible.mouth,1);
  for (const key of ['rightEye','nose','mouth']) assert.ok(Math.abs(visible.points[key].x-(measured[key].x+6))<1);
  assert.equal(result.frames[3][0].mouth,0,'an occluding surface hides the mouth');
  assert.equal(result.frames[4].length,0,'a cut clears every recovered region');

  const hold=timeline([sample(0,true),sample(3,true),...Array.from({length:20},(_,i)=>sample(Math.min(15,6+i),false)),
    sample(15,false,true),frame(42),frame(225),sample(15,false)]);
  const prolonged=await createRenderer().render(hold,[subject(measured)],{discoverFaces:false});
  for (let i=11;i<22;i++) {
    const [face]=prolonged.frames[i];
    assert.ok(face,'confirmed stationary pose on frame '+i);
    assert.deepEqual(Array.from(face.eyes),[0,1],'the far eye stays hidden');
    assert.ok(Math.abs(face.points.nose.x-measured.nose.x-15)<1);
  }
  assert.equal(prolonged.frames[22][0]?.mouth,0,'a covered lip no longer matches the held profile');
  assert.deepEqual(prolonged.frames.slice(23).map(row=>row.length),[0,0,0],
    'no paint remains on a departing face or crosses the cut');

  const cropped=timeline([sample(0,true,false,true),sample(3,true,false,true),sample(6,false,false,true)]);
  const [visibleProfile]=(await createRenderer().render(cropped,[subject(measured)],{discoverFaces:false})).frames[2];
  assert.deepEqual(Array.from(visibleProfile.eyes),[0,1]);
  assert.equal(visibleProfile.mouth,1);
  assert.equal(visibleProfile.nose,0,'a flat region beyond the silhouette cannot wear nose paint');
});

test('a profile accepted before the placement frame replaces its temporary sparse paint',async()=>{
  const front=anchors(49,15,19), lower=anchors(54,33,20), poster=anchors(54,39,20);
  function profile(points) {
    return {anchors:points,mesh:Array.from({length:478},()=>({...points.nose,z:0})),
      profile:true,profileSpan:34,leftEyeOpacity:1,rightEyeOpacity:0,noseOpacity:1,mouthOpacity:1};
  }
  const moving=anchors(49,21,19);
  const one=[frame(38,[{anchors:front,speckled:true}]),frame(38,[{anchors:moving,speckled:true}]),
    frame(38,[{anchors:lower,speckled:true}]),frame(38,[{anchors:poster,texture:4}])];
  one[1].people=[profile(lower)];
  one[2].people=[profile(lower)];
  one[3].people=[profile(poster)];
  const faces=[subject(poster,{...profile(poster),geometry:profile(poster)})];
  const source=timeline(one,{fitFrameIndex:3,fitPoster:one[3]});
  const engine=createRenderer();
  const result=await engine.render(source,faces);
  assert.equal(engine.facesAt(source,0)[0].slot,1,'the first sparse proposal gets a temporary slot');
  assert.deepEqual(result.frames.map(row=>row.length),[1,1,1,1]);
  assert.equal(result.frames[1][0].profile,true);

  const neighbor=anchors(86,15,19);
  const group=one.map((image,i)=>i<2 ? frame(38,[{anchors:i ? lower : front,speckled:true},
    {anchors:neighbor,speckled:true}]) : image);
  group[1].people=[profile(lower)];
  const distinct=await createRenderer().render(timeline(group,{fitFrameIndex:3}),faces);
  assert.ok(distinct.frames[1].some(face=>Math.abs(face.points.nose.x-neighbor.nose.x)<2),
    'a separate nearby person keeps their paint despite dropping detection on the same frame');
});

test('a last measured turn carries only visible features through a sustained detection gap',async()=>{
  const guide={
    leftEye:{x:39,y:23},rightEye:{x:56,y:25},nose:{x:35,y:37},mouth:{x:45,y:51}
  };
  function sample(shift,detect=false,coverLip=false,depth=9) {
    const pixels=frame(42);
    for (let y=11;y<=66;y++) for (let x=20+shift;x<=71+shift;x++) {
      const srcX=x-shift;
      if (coverLip && Math.hypot(srcX-guide.mouth.x,y-guide.mouth.y)<13) continue;
      const noise=Math.sin(srcX*13.7+y*71.9)*15271;
      pixels.data.fill(24+205*(noise-Math.floor(noise)),4*(y*width+x),4*(y*width+x)+3);
    }
    if (detect) {
      const shifted=Object.fromEntries(Object.entries(guide).map(([key,p])=>[key,{x:p.x+shift,y:p.y}]));
      const mesh=Array.from({length:478},()=>({...shifted.nose,z:0}));
      [mesh[33],mesh[133]]=[{x:37+shift,y:23,z:depth},{x:41+shift,y:23,z:depth}];
      [mesh[263],mesh[362]]=[{x:50+shift,y:25,z:-depth},{x:62+shift,y:25,z:-depth}];
      pixels.people=[{anchors:shifted,mesh}];
    }
    return pixels;
  }
  const continued=[sample(0,true),sample(5,true),sample(9),sample(12),sample(13),
    ...Array.from({length:10},()=>sample(13)),sample(13,false,true),sample(13),frame(225)];
  const result=await createRenderer().render(timeline(continued),[subject(guide)],{discoverFaces:false});
  assert.deepEqual(Array.from(result.frames[1][0].eyes),[1,1]);
  for (let i=2;i<continued.length-1;i++) {
    const [face]=result.frames[i];
    assert.ok(face,'continuous wearer on frame '+i);
    assert.deepEqual(Array.from(face.eyes),[0,1],'the hidden eye stays unpainted');
    const shift=i===2 ? 9 : i===3 ? 12 : 13;
    assert.ok(Math.abs(face.points.rightEye.x-guide.rightEye.x-shift)<1);
    assert.equal(face.mouth,i===15 ? 0 : 1);
  }
  assert.equal(result.frames.at(-1).length,0);

  const headOn=[sample(0,true,false,1),sample(5,true,false,1),sample(9)];
  const frontal=await createRenderer().render(timeline(headOn),[subject(guide)],{discoverFaces:false});
  assert.deepEqual(Array.from(frontal.frames[2][0].eyes),[1,1],'foreshortening alone does not hide an eye');
});

test('Single follows a measured profile opening back out toward the camera',async()=>{
  const narrow=anchors(48,29,5), open=anchors(76,31,26);
  const mesh=a=>Array.from({length:478},()=>({...a.nose,z:0}));
  const side={anchors:narrow,mesh:mesh(narrow),profile:true,profileSpan:26,
    leftEyeOpacity:0,rightEyeOpacity:1,noseOpacity:1,mouthOpacity:1,speckled:true};
  const front={anchors:open,mesh:mesh(open),texture:3};
  const clip=timeline([frame(30,[side]),frame(54,[side]),frame(30,[front])]);
  const result=await createRenderer().render(clip,[subject(narrow)],{discoverFaces:false});
  assert.deepEqual(result.frames.map(row=>row.length),[1,1,1]);
  assert.equal(result.frames[2][0].points.nose.x,open.nose.x);
  assert.equal(result.frames[2][0].points.nose.y,open.nose.y);
});

test('an advancing foreground covers only the animated mouth until the lips reappear', async () => {
  const engine=createRenderer(), guide=anchors(61,23,26);
  const paintFrame=(handTop, closed=false)=>{
    const image=frame(35,[]);
    image.people=[{anchors:guide}];
    for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
      const dx=x-guide.mouth.x,dy=y-guide.mouth.y;
      let value=35;
      if (Math.abs(x-61)<=20 && y>=13 && y<=67) value=173;
      if (Math.abs(dx)<9 && Math.abs(dy)<(closed ? 1.5 : 6)) value=30;
      if (Math.abs(x-62)<14 && y>=handTop) {
        const r=Math.sin((x-62)*1.72+(y-handTop)*2.53);
        value=184+35*r;
      }
      const i=4*(y*width+x);
      image.data.fill(value,i,i+3);
    }
    return image;
  };
  const opens=Array.from({length:5},()=>paintFrame(57));
  const frames=[...opens,paintFrame(40),paintFrame(40),paintFrame(57),paintFrame(57)];
  const source=timeline(frames);
  const args=[subject(guide)];
  const first=await engine.render(source,args);
  assert.deepEqual(first.frames.map(row=>row[0].mouth),[1,1,1,1,1,0,0,1,1]);
  for (const row of first.frames) {
    assert.deepEqual(row[0].eyes,[1,1]);
    assert.equal(row[0].nose,1);
  }
  const talking=await engine.render(timeline([...opens,paintFrame(Infinity,true),paintFrame(Infinity,true)]),args);
  assert.ok(talking.frames.every(row=>row[0].mouth===1));
  const held=await engine.render(source,args,{momentEdits:[{frameIndex:5,subjectIndex:0,slot:0,
    guideAnchors:guide,anchors:guide,profile:false,mouthOpacity:1}]});
  assert.equal(held.frames[5][0].mouth,1);
});

test('a rapid turn recovers one compressed eye before the first measured face',async()=>{
  const face=(left,right,nose)=>{
    const guide={
      leftEye:{x:left,y:31},rightEye:{x:right,y:31},nose:{x:nose,y:46},mouth:{x:nose-2,y:54}
    };
    return {anchors:guide,mesh:Array.from({length:478},()=>({...guide.nose,z:0}))};
  };
  const first=face(47,73,69), next=face(35,64,52), clear=face(31,63,48);
  function scene(eye,compression,person) {
    const image=frame(169,person ? [person] : []);
    for (let y=18;y<44;y++) for (let x=eye-14;x<=eye+14;x++) {
      const u=(x-eye)/compression,v=y-31;
      const iris=110*Math.exp(-(u*u/17+v*v/12));
      const lid=55*Math.exp(-((u+3)**2/40+(v+.2*u+3)**2/2));
      const brow=34*Math.exp(-((u-2)**2/32+(v+8)**2/3));
      const k=4*(y*width+x);
      image.data.fill(169-iris-lid-brow,k,k+3);
    }
    return image;
  }
  const pixels=[frame(169),scene(70,.52),scene(47,1,first),scene(35,1,next),scene(31,1,clear)];
  const input=timeline(pixels,{fitDetected:false});
  const persons=[subject(first.anchors,{geometry:first,detected:false})];
  const recovered=await createRenderer().render(input,persons);
  assert.equal(recovered.frames[0].length,0,'the backward fit must stop at the previous frame');
  const [eye]=recovered.frames[1];
  assert.ok(eye,'verified foreshortened eye');
  assert.deepEqual(eye.eyes,[1,0]);
  assert.equal(eye.nose,0);
  assert.equal(eye.mouth,0);
  assert.ok(Math.hypot(eye.points.leftEye.x-70,eye.points.leftEye.y-31)<=4);
  const blank=timeline([pixels[0],frame(169),...pixels.slice(2)],{fitDetected:false});
  assert.equal((await createRenderer().render(blank,persons)).frames[1].length,0,'projected motion alone cannot paint an eye');
});
