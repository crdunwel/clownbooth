const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {runInNewContext} = require('node:vm');

const window = {};
runInNewContext(readFileSync(join(__dirname, '../tongue-mask.js'), 'utf8'), {window});
const {detect} = window.ClownTongueMask;

function contours(lowerOpening = 35) {
  return [[50,-34],[50,51],[45,-23],[45,lowerOpening]].map(([width, height]) =>
    Array.from({length:11}, (_, i) => ({x:100-width*Math.cos(i*Math.PI/10),
      y:83+height*Math.sin(i*Math.PI/10)})));
}

function portrait(tongue, bottom = Infinity, bruise = false) {
  return (x, y) => {
    if (y>=bottom) return null;
    if (tongue && ((x-101)/27)**2 + ((y-125)/50)**2 < 1) return [130,82,86];
    if (((x-100)/45)**2 + ((y-83)/(y>83 ? 35 : 23))**2 < 1) {
      return y<75 ? [225,215,210] : [36,19,20];
    }
    if (((x-100)/50)**2 + ((y-83)/(y>83 ? 51 : 34))**2 < 1) return [159,73,90];
    if (bruise && ((x-100)/25)**2 + ((y-158)/10)**2 < 1) return [130,82,86];
    return [169,123,93];
  };
}

test('a protruding tongue is traced through an open mouth, even in a rotated crop', () => {
  const angle = .48;
  const c = Math.cos(angle), s = Math.sin(angle);
  const toImage = ({x,y}) => ({x:70+c*x-s*y, y:50+s*x+c*y});
  const sample = portrait(true, 158);
  const read = (x,y) => sample(c*(x-70)+s*(y-50), c*(y-50)-s*(x-70));
  const mask = detect({}, contours(), toImage, read, .56);
  assert.ok(mask?.length>12);
  assert.ok(Math.max(...mask.map(p => p.y))>150, 'the mask reaches below the lower lip');
  assert.ok(Math.min(...mask.map(p => p.y))<114, 'the mask reaches into the opening');
  const belowLip = mask.filter(p => p.y>142);
  assert.ok(belowLip.every(p => p.x>68 && p.x<134), 'the exposed mask stays between the tongue edges');
});

test('an ordinary open mouth keeps its paint, including lipstick and separate discoloration below it', () => {
  const lip = contours();
  assert.equal(detect({}, lip, p => p, portrait(false)), undefined);
  assert.equal(detect({}, lip, p => p, portrait(false, Infinity, true), .49), undefined);
});

test('a closed or small mouth skips pixel analysis', () => {
  const read = () => assert.fail('should not sample pixels');
  assert.equal(detect({}, contours(0), p => p, read, .01), undefined);
  const closed = contours(-22);
  assert.equal(detect({}, closed, p => p, read), undefined);
  assert.equal(detect({}, contours(), p => ({x:p.x*.26, y:p.y*.26}), read), undefined);
});
