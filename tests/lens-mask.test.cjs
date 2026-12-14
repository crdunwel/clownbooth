const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {runInNewContext} = require('node:vm');

const window = {};
runInNewContext(readFileSync(join(__dirname,'../lens-mask.js'),'utf8'),{window});
const anchors = {leftEye:{x:90,y:106},rightEye:{x:150,y:106}};
const eyes = Object.values(anchors);
const skin = [159,120,100], opaque = [21,25,30];
const ellipse = (x,y,center,rx,ry) => ((x-center.x)/rx)**2+((y-center.y)/ry)**2;
const lens = (x,y,eye) => ellipse(x,y,{x:eye.x,y:eye.y+4},27,25);

function contains(points, point) {
  let inside = false;
  for (let i=0,j=points.length-1; i<points.length; j=i++) {
    const a=points[i], b=points[j];
    if ((a.y>point.y)!==(b.y>point.y) && point.x<a.x+(b.x-a.x)*(point.y-a.y)/(b.y-a.y)) inside=!inside;
  }
  return inside;
}

test('an opaque pair supplies two masks through small lens reflections', () => {
  const masks = window.ClownLensMask.detect(anchors,(x,y)=>{
    for (const eye of eyes) {
      if (ellipse(x,y,{x:eye.x-5,y:eye.y-11},2,3)<1) return [190,190,188];
      if (lens(x,y,eye)<1) return opaque;
    }
    return skin;
  });
  assert.equal(masks.length,2);
  for (const [i,mask] of masks.entries()) {
    assert.ok(contains(mask,eyes[i]));
    assert.ok(contains(mask,{x:eyes[i].x,y:eyes[i].y+16}));
    assert.ok(!contains(mask,{x:eyes[i].x,y:eyes[i].y+38}));
  }
});

test('one large shadow, dark pupils and clear lens rims do not supply opaque lens masks', () => {
  const shadow = (x,y) => lens(x,y,eyes[0])<1 ? opaque : skin;
  const pupils = (x,y) => eyes.some(eye=>ellipse(x,y,eye,11,6)<1) ? opaque : skin;
  const clearFrames = (x,y) => eyes.some(eye=>{
    const radius=lens(x,y,eye);
    return radius>.82 && radius<1 || ellipse(x,y,eye,11,6)<1;
  }) ? opaque : skin;
  for (const otherwiseVisible of [shadow,pupils,clearFrames]) {
    assert.equal(window.ClownLensMask.detect(anchors,otherwiseVisible).length,0);
  }
});
