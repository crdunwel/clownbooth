const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {runInNewContext} = require('node:vm');

const paint = readFileSync(join(__dirname, '../paint.js'),'utf8');
const anchors = {leftEye:{x:34,y:40},rightEye:{x:62,y:41},nose:{x:49,y:56},mouth:{x:50,y:72}};

test('hiding the last visible feature leaves the source untouched, and restoring it follows detector visibility', () => {
  let layers = 0;
  const window = {ClownMaterial:{apply(){layers++;}}};
  runInNewContext(paint,{window,Path2D:class {}});
  const measured = {profile:true,leftEyeOpacity:1,rightEyeOpacity:0,noseOpacity:0,mouthOpacity:0};
  const draw = hiddenFeatures => window.ClownPaint.draw({},anchors,'classic',1,{hiddenFeatures},measured);
  draw({leftEye:true});
  assert.equal(layers,0);
  draw({});
  assert.equal(layers,1);
  draw({rightEye:true});
  assert.equal(layers,2);
  const hiddenFeatures = {leftEye:true,rightEye:true,nose:true,mouth:true};
  window.ClownPaint.draw({},anchors,'pierrot',1,{hiddenFeatures});
  assert.equal(layers,2);
});
