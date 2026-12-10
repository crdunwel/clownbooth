// Reviewed scene labels for one local fixture. Run on a fresh report from
// evaluate-gif.cjs after changing the tracker or painter.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');

const inputSha256 = '9a951ef64801f35f94f543f0e908412055ec6654736cad3de7c957a7c6db05f8';
const parts = ['leftEye', 'rightEye', 'nose', 'mouth'];

// Runs in the review browser only for the matching input. The source has no
// teal ink here. Count the Classic eye paint after GIF palette quantization.
function installPixelCheck() {
  window.inspectReviewFrame = (frame, output, report) => {
    const number = frame.index+1;
    if (number < 31 || number > 39) return;
    const r = report.photoRect, sx = output.displayWidth/report.printWidth, sy = output.displayHeight/report.printHeight;
    const x = Math.round(r.x*sx), y = Math.round((r.y+r.height*46/363)*sy);
    const w = Math.round((r.x+r.width*40/320)*sx)-x, h = Math.round((r.y+r.height*100/363)*sy)-y;
    const ctx = new OffscreenCanvas(w,h).getContext('2d');
    ctx.drawImage(output,x,y,w,h,0,0,w,h);
    const {data} = ctx.getImageData(0,0,w,h);
    let count = 0;
    for (let i=0; i<data.length; i+=4) {
      if (data[i+1]-data[i]>24 && data[i+2]-data[i]>30 && data[i+1]>48) count++;
    }
    frame.encodedEyePaintPixels = count;
  };
}

function check(report) {
  assert.equal(report.inputSha256, inputSha256, 'These labels belong to the original cartoon GIF. Check the input SHA-256.');
  assert.equal(report.decodedOutputFrames, 185, 'Downloaded GIF must decode to 185 displayed frames.');
  assert.equal(report.frames.length, 185, 'Expected diagnostics for all 185 frames.');
  const {workingWidth:width, workingHeight:height} = report;
  const inView = point => point.x >= 0 && point.x < width && point.y >= 0 && point.y < height;
  for (const [index,frame] of report.frames.entries()) {
    assert.equal(frame.index, index, 'Missing or out-of-order diagnostic frame '+(index+1));
    for (const face of frame.faces) for (const name of parts) {
      const point = face.anchors[name], opacity = face.opacity[name];
      assert.ok(point && Number.isFinite(point.x) && Number.isFinite(point.y), 'Invalid '+name+' anchor in frame '+(index+1));
      assert.ok(Number.isFinite(opacity) && opacity >= 0 && opacity <= 1, 'Invalid '+name+' opacity in frame '+(index+1));
    }
  }

  function scene(title, first, last, expectedCount, checkFaces) {
    for (let number=first; number<=last; number++) {
      const faces = report.frames[number-1].faces;
      const label = title+', frame '+number;
      assert.equal(faces.length, expectedCount, label+' expected '+expectedCount+' paint calls');
      if (checkFaces) checkFaces(faces, label);
    }
    console.log('PASS',title,'(frames '+first+'–'+last+')');
  }

  function visible(face, names, label) {
    for (const name of names) {
      assert.ok(face.opacity[name] >= .2, label+' expected visible '+name);
      assert.ok(inView(face.anchors[name]), label+' expected '+name+' inside the image');
    }
  }

  function partial(face, shown, label) {
    visible(face, shown, label);
    for (const name of parts.filter(name=>!shown.includes(name))) {
      assert.equal(face.opacity[name], 0, label+' expected absent '+name);
    }
  }

  scene('Opening portrait',1,8,1,([face],label)=>visible(face,parts,label));
  // Approximate pupil centers read from the unpainted source. The far eye,
  // nose and lips are deliberately excluded from the backward eye fit.
  const sliver = report.frames[17].faces.find(face => face.anchors.leftEye.x > width/2);
  assert.ok(sliver?.inkEyes && sliver.opacity.leftEye >= .2 &&
    sliver.anchors.leftEye.x > width-7 && sliver.anchors.leftEye.x < width+8,
    'Frame 18 lost the measured eye straddling the right edge');
  for (const part of ['rightEye','nose','mouth']) assert.equal(sliver.opacity[part],0,'Frame 18 added '+part);
  const enteringEye = [[311,139],[305,139],[292,139],[286,139],[274,140],[262,139]];
  for (const [offset,[x,y]] of enteringEye.entries()) {
    const number = 19 + offset, label = 'Entering eye, frame '+number;
    const faces = report.frames[number-1].faces;
    assert.equal(faces.length, 2, label+' expected both people');
    const right = faces.find(face => face.anchors.leftEye.x > width/2);
    assert.ok(right, label+' missing the person entering from the right');
    partial(right, ['leftEye'], label);
    const eye = right.anchors.leftEye;
    assert.ok(Math.hypot(eye.x-x,eye.y-y) <= 8, label+' missed the visible pupil');
  }
  console.log('PASS Backward-tracked eye (frames 18–24)');
  scene('Two people during the pan',26,29,2,(faces,label)=>{
    const [left,right] = [...faces].sort((a,b)=>a.anchors.nose.x-b.anchors.nose.x);
    assert.ok(left.anchors.nose.x < width/2 && right.anchors.nose.x > width/2 &&
      right.anchors.nose.x-left.anchors.nose.x > width*.4, label+' expected separated faces on opposite sides');
    // One eye on the left character legitimately leaves the frame first.
    visible(left,['rightEye','nose','mouth'],label+' left character');
    visible(right,parts,label+' right character');
  });
  // The camera also bobs back toward her. A constant outward velocity or a
  // center clamped to the image edge misses the visible tip of the eye.
  // Approximate centers from the unpainted eye crop registered to frame 30.
  const exitingEye = [[7,73],[-2,75],[6,70],[4,71],[3,71],[-6,73],[-9,75],[1,70]];
  for (const [offset,[x,y]] of exitingEye.entries()) {
    const number = 31+offset, label = 'Exiting eye, frame '+number;
    const faces = report.frames[number-1].faces;
    assert.equal(faces.length, 2, label+' expected both people');
    const woman = faces.find(face => face.anchors.rightEye.x < width/2);
    assert.ok(woman && woman.opacity.rightEye >= .2, label+' lost her visible eye');
    for (const name of ['leftEye','nose','mouth']) {
      assert.equal(woman.opacity[name], 0, label+' painted the cropped '+name);
    }
    const eye = woman.anchors.rightEye;
    assert.ok(Math.hypot(eye.x-x,eye.y-y)<=8, label+' missed the edge of the eye');
    assert.ok(report.frames[number-1].encodedEyePaintPixels > 0, label+' has no teal eye paint in the downloaded GIF; rerun evaluate-gif.cjs for pixel counts');
  }
  assert.equal(report.frames[38].encodedEyePaintPixels, 0, 'The colored eye paint should disappear on frame 39');
  console.log('PASS Forward-tracked eye (frames 31–38)');
  scene('Exit at the shot change',39,42,1,([face],label)=>{
    assert.ok(face.anchors.rightEye.x > width/2, label+' expected only the remaining character');
  });
  for (const number of [34,35,36,37,38]) {
    const right = report.frames[number-1].faces.find(face => face.anchors.nose.x > width/2);
    assert.ok(right?.inkLips, 'Pan, frame '+number+' lost the visible lip contour');
    visible(right, ['mouth'], 'Pan, frame '+number);
  }
  const crop = report.frames[38].faces[0];
  assert.ok(crop?.inkLips && crop.inkEyes, 'The sudden crop on frame 39 lost the drawn mouth or pupils');
  console.log('PASS Lip contour during the pan and crop (frames 34–39)');
  scene('Close-up of the eyes',74,102,1,([face],label)=>partial(face,['leftEye','rightEye'],label));
  const byHorizontalPosition = (a,b)=>a.anchors.nose.x-b.anchors.nose.x;
  const [woman,entrant]=[...report.frames[26].faces].sort(byHorizontalPosition);
  assert.notEqual(woman.look,entrant.look,'The two registered looks should be distinct in this automatic export');
  for (const frame of report.frames) {
    const ordered=[...frame.faces].sort(byHorizontalPosition);
    if (!ordered.length) continue;
    if (frame.index<17 || ordered.length===2) {
      assert.equal(ordered[0].look,woman.look,'First character changed look on frame '+(frame.index+1));
    }
    if (frame.index>=17) {
      assert.equal(ordered.at(-1).look,entrant.look,'Entering character changed look on frame '+(frame.index+1));
    }
  }
  console.log('PASS Each character keeps its look through the pan and cutaways');
  scene('Ticker cutaway',103,130,0);
  scene('Exposed mouth in rear view',131,185,1,([face],label)=>partial(face,['mouth'],label));
}

module.exports = {inputSha256, installPixelCheck};
if (require.main === module) {
  try {
    if (process.argv.length !== 3) throw Error('Usage: node tests/check-cartoon-gif.cjs <frames.json>');
    check(JSON.parse(readFileSync(process.argv[2],'utf8')));
  } catch (error) {
    console.error(error.message);
    process.exitCode=1;
  }
}
