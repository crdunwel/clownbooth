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
function frame(background, people = []) {
  const data = new Uint8ClampedArray(width*height*4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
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
    const index = 4*(y*width+x);
    data[index] = data[index+1] = data[index+2] = value;
    data[index+3] = 255;
  }
  return {width,height,data,people};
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

function createRenderer() {
  let calls = 0, drawn = [];
  const window = {
    ClownMesh:{
      sameFace:(a,b) => Math.hypot(a.anchors.nose.x-b.anchors.nose.x,a.anchors.nose.y-b.anchors.nose.y) < 7,
      referenceFace:() => ({inferred:true})
    },
    ClownPhoto:{async animationFaces(canvas) { calls++; return canvas.people; }},
    ClownPaint:{draw(ctx, points, look, intensity, sizes, geometry) {
      drawn.push({points,look, mouthSize:sizes.mouth, noseSize:sizes.nose, nose:sizes.noseOpacity,mouth:sizes.mouthOpacity,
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
    async render(source, faces, options = {}) {
      const counts = [], frames = [];
      const stream = window.ClownGifRender.renderFrames(source,{
        frame:source.poster, photoRect:{x:0,y:0,width,height}, faces,
        newFaceLook:{look:'new arrival',intensity:80}, onFaceCount:n => counts.push(n),
        signal:new AbortController().signal,...options
      });
      for await (const _ of stream) { frames.push(drawn); drawn = []; }
      return {counts,frames};
    }
  };
}

const alice = {anchors:anchors(30), texture:0};
const aliceMoving = {anchors:anchors(35), texture:0};
const bob = {anchors:anchors(92), texture:2};
const closeUp = {anchors:anchors(62,30,23), texture:5, noseOpacity:0, mouthOpacity:0};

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
