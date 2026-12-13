const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {runInNewContext} = require('node:vm');

const window = {};
runInNewContext(readFileSync(join(__dirname, '../forehead-mask.js'), 'utf8'), {window});
const {detect} = window.ClownForeheadMask;

function portrait(sample, angle = 0, span = 130) {
  const dx = span*Math.cos(angle), dy = span*Math.sin(angle);
  const toImage = (x,y) => ({x:230+dx*x-dy*y, y:180+dy*x+dx*y});
  const toLocal = ({x,y}) => ({x:((x-230)*dx+(y-180)*dy)/(span*span),
    y:((y-180)*dx-(x-230)*dy)/(span*span)});
  const anchors = {leftEye:toImage(-.5,0),rightEye:toImage(.5,0)};
  const mask = detect(anchors,(x,y)=>{
    const local = toLocal({x,y});
    return sample(local.x,local.y);
  });
  return mask?.map(toLocal) ?? null;
}

test('a dark brim follows a curved edge in a rolled portrait', () => {
  const edge = x => -.35+.08*x+.04*x*x;
  const mask = portrait((x,y)=>y<edge(x) ? [68,65,67] : [150,115,94],.38);
  assert.ok(mask, 'the dark band crosses the bridge and both eyes');
  const border = mask.slice(1,-1);
  assert.ok(border[0].x<-.9 && border.at(-1).x>.9);
  assert.ok(border.every(({x,y})=>Math.abs(y-edge(x))<.045), 'the trace stays near the visible brim');
});

test('skin gradients, brows, frames, and an isolated shadow do not mask the forehead', () => {
  const skin = y=>[161+10*y,128+10*y,104+10*y];
  const dark = [43,41,41];
  assert.equal(portrait((_,y)=>skin(y)),null);
  assert.equal(portrait((x,y)=>{
    const brow = ((Math.abs(x)-.5)/.28)**2+((y+.24)/.05)**2<1;
    return brow ? dark : skin(y);
  }),null);
  assert.equal(portrait((_,y)=>y>-.35 && y<-.29 ? dark : skin(y)),null);
  assert.equal(portrait((x,y)=>Math.abs(x)<.35 && y<-.33 ? dark : skin(y)),null);
});

test('a distant face skips the forehead pixel scan', () => {
  assert.equal(portrait(()=>assert.fail('should not sample pixels'),0,30),null);
});
