const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {runInNewContext} = require('node:vm');
const {test} = require('node:test');
const assert = require('node:assert/strict');

const code = readFileSync(join(__dirname,'..','group-recovery.js'),'utf8');

function anchors(x,y,scale=20) {
  return {leftEye:{x:x-scale/2,y},rightEye:{x:x+scale/2,y},nose:{x,y:y+scale/2},mouth:{x,y:y+scale}};
}

function hit(x,y) {
  const {leftEye,rightEye,nose,mouth}=anchors(x,y);
  return {confidence:.97,box:{x:x-20,y:y-14,width:40,height:48},
    eyes:[leftEye,rightEye],nose,mouthCorners:[{x:x-5,y:mouth.y},{x:x+5,y:mouth.y}]};
}

function runHelper(mesh,proposals) {
  let inferences=0;
  const window={
    ClownMesh:{
      sameFace:(a,b)=>Math.abs(a.anchors.nose.x-b.anchors.nose.x)<8,
      detect:async()=>[],
      detectInBox:mesh,
    },
    ClownPhoto:{profileFromMesh:face=>face},
  };
  const canvas={width:320,height:240,getContext:()=>({drawImage(){}})};
  runInNewContext(code,{window, AbortController, setTimeout, clearTimeout,
    document:{createElement:()=>({...canvas})}});
  const recover=faces=>window.ClownGroupRecovery.recover(canvas,faces,{loadYuNet:async()=>({
    detect:async source=>{inferences++;return source===canvas ? proposals : [];},
  })});
  return {recover,inferences:()=>inferences};
}

test('small-face recovery skips portrait close-ups',async()=>{
  const {recover,inferences}=runHelper(async()=>[],[]);
  assert.equal((await recover([{mesh:[{}],anchors:anchors(90,84,70)}])).length,0);
  assert.equal(inferences(),0);
});

test('a compatible crop adds a distinct wearer while duplicates and mismatches stay out',async()=>{
  const existing={mesh:[{}],anchors:anchors(90,84)};
  const recovered={mesh:[{}],anchors:anchors(220,84)};
  const {recover}=runHelper(async(_source,box)=>box.x<230 ? [recovered] : [existing],
    [hit(90,84),hit(220,84),hit(282,84)]);
  const faces=await recover([existing]);
  assert.equal(faces.length,1);
  assert.equal(faces[0].anchors,recovered.anchors);
});

test('a second framing can recover a wearer missed by the first crop',async()=>{
  const existing={mesh:[{}],anchors:anchors(90,84)};
  const recovered={mesh:[{}],anchors:anchors(220,84)};
  const views=[];
  const {recover}=runHelper(async(_source,box,_signal,mirror)=>{
    views.push([Math.round(box.width),mirror]);
    return mirror && box.width<40 ? [recovered] : [];
  },[hit(220,84)]);
  const faces=await recover([existing]);
  assert.equal(faces[0].anchors,recovered.anchors);
  assert.deepEqual(views,[[40,false],[40,true],[38,false],[38,true]]);
});
