const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');
const {runInNewContext} = require('node:vm');

const context = {window:{}};
runInNewContext(readFileSync(join(__dirname, '..', 'photo.js'), 'utf8'), context);
const {profileFromMesh, profileFacesFromMesh} = context.window.ClownPhoto;

const point = (x,y,z=0) => ({x,y,z});
function sideFace(mirror = false) {
  const flip = ({x,y,z}) => point(mirror ? 200-x : x, y, z);
  const mesh = Array.from({length:478}, () => point(100,80));
  mesh[33] = flip(point(75,60,-20));
  mesh[133] = flip(point(103,60,-20));
  mesh[263] = flip(point(127,60,40));
  mesh[362] = flip(point(131,60,40));
  mesh[234] = flip(point(43,83,-28));
  mesh[454] = flip(point(101,82,40));
  const eyes = [flip(point(89,60)),flip(point(129,60))].sort((a,b) => a.x-b.x);
  return {mesh,anchors:{leftEye:eyes[0],rightEye:eyes[1],nose:flip(point(162,87)),mouth:flip(point(147,111))}};
}

test('a side view paints the nearer eye and only supported in-frame features', () => {
  for (const mirrored of [false,true]) {
    const face = sideFace(mirrored);
    const fit = profileFromMesh(face,200,100);
    assert.ok(fit.profile);
    assert.deepEqual([fit.leftEyeOpacity,fit.rightEyeOpacity],mirrored ? [0,1] : [1,0]);
    assert.equal(fit.noseOpacity,1);
    assert.equal(fit.mouthOpacity,0);
    assert.equal(profileFromMesh(face,200,150).mouthOpacity,1);
  }
});

test('similar eye depths keep the original frontal fit', () => {
  const face = sideFace();
  for (const i of [33,133,263,362]) face.mesh[i].z = 0;
  assert.equal(profileFromMesh(face,200,150),face);
});

test('a smaller ear detection is discarded without losing a nearby person', () => {
  const face = sideFace();
  const small = x => ({anchors:{
    leftEye:point(x,78),rightEye:point(x+8,78),nose:point(x+4,85),mouth:point(x+4,90)
  }});
  const ear = small(41), neighbor = small(179);
  const fits = profileFacesFromMesh([face,ear,neighbor],200,150);
  assert.equal(fits.length,2);
  assert.equal(fits[1],neighbor);
});
