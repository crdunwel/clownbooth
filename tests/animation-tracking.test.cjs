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
        value = 100 + 98*Math.sin(dx*1.5 + dy*0.81 + person.texture);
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
      drawn.push({points,look,nose:sizes.noseOpacity,mouth:sizes.mouthOpacity,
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
