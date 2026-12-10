// Reviewed scene labels for one local fixture. Run on a fresh report from
// evaluate-gif.cjs after changing the tracker or painter.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');

const inputSha256 = '9a951ef64801f35f94f543f0e908412055ec6654736cad3de7c957a7c6db05f8';
const parts = ['leftEye', 'rightEye', 'nose', 'mouth'];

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
  scene('Two people during the pan',26,29,2,(faces,label)=>{
    const [left,right] = [...faces].sort((a,b)=>a.anchors.nose.x-b.anchors.nose.x);
    assert.ok(left.anchors.nose.x < width/2 && right.anchors.nose.x > width/2 &&
      right.anchors.nose.x-left.anchors.nose.x > width*.4, label+' expected separated faces on opposite sides');
    // One eye on the left character legitimately leaves the frame first.
    visible(left,['rightEye','nose','mouth'],label+' left character');
    visible(right,parts,label+' right character');
  });
  for (const number of [34,35,36,37,38]) {
    const right = report.frames[number-1].faces.find(face => face.anchors.nose.x > width/2);
    assert.ok(right?.inkLips, 'Pan, frame '+number+' lost the visible lip contour');
    visible(right, ['mouth'], 'Pan, frame '+number);
  }
  console.log('PASS Lip contour during the pan (frames 34–38)');
  scene('Close-up of the eyes',74,102,1,([face],label)=>partial(face,['leftEye','rightEye'],label));
  scene('Ticker cutaway',103,130,0);
  scene('Exposed mouth in rear view',131,185,1,([face],label)=>partial(face,['mouth'],label));
}

try {
  if (process.argv.length !== 3) throw Error('Usage: node tests/check-cartoon-gif.cjs <frames.json>');
  check(JSON.parse(readFileSync(process.argv[2],'utf8')));
} catch (error) {
  console.error(error.message);
  process.exitCode=1;
}
