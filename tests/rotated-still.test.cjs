const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {runInNewContext} = require('node:vm');
const {test} = require('node:test');
const assert = require('node:assert/strict');

const code=readFileSync(join(__dirname,'..','rotated-still.js'),'utf8');

function fixture(angle=90,{shift=0,profile=false,overlap=false}={}) {
  const anchors={leftEye:{x:84,y:80},rightEye:{x:116,y:80},nose:{x:100,y:97},mouth:{x:100,y:116}};
  const hit={confidence:.86,box:{x:65,y:45,width:70,height:100},eyes:[anchors.leftEye,anchors.rightEye],
    nose:anchors.nose,mouthCorners:[{x:87,y:116},{x:113,y:116}]};
  const attempts=[];
  const canvas={getContext:()=>({translate(){},drawImage(){},rotate(r){attempts.push(Math.round(r*180/Math.PI));}})};
  const detector={async detect(){return attempts.at(-1)===angle ? [hit] : [];}};
  const window={
    ClownMesh:{
      sameFace:()=>false,
      async detectInBox(source,b,signal,mirror) {
        const f={...anchors,mouth:{x:anchors.mouth.x+(mirror?shift:0),y:116}};
        return [{anchors:f,mesh:[{x:101,y:102,z:-7}],pose:[0]}];
      }
    },
    ClownPhoto:{profileFromMesh:f=>profile?{...f,profile:true,profileSpan:36,leftEyeOpacity:1,rightEyeOpacity:0}:f},
    ClownGroupRecovery:{separateWearer:()=>!overlap}
  };
  runInNewContext(code,{window,performance,document:{createElement:()=>canvas}});
  const search=(known=[],options={})=>window.ClownRotatedStill.search({width:600,height:400},known,
    {maxFaces:12,loadYuNet:async()=>detector,...options});
  return {attempts,search};
}

test('quarter and half turns preserve eye order, depth and all source coordinates',async()=>{
  for(const [angle,expected] of [[90,[80,316,80,284,102,299]],[-90,[520,84,520,116,498,101]],[180,[516,320,484,320,499,298]]]) {
    const faces=await fixture(angle).search();
    assert.equal(faces.length,1);
    const {anchors:{leftEye:l,rightEye:r},mesh:[p],pose}=faces[0];
    assert.deepEqual([l.x,l.y,r.x,r.y,p.x,p.y],expected);
    assert.equal(p.z,-7);
    assert.equal(pose,null);
  }
});

test('a rotated candidate needs a repeatable fit, independent of existing wearers',async()=>{
  assert.equal((await fixture(90,{shift:12}).search()).length,0);
  assert.equal((await fixture(90,{overlap:true}).search()).length,0);
  const [f]=await fixture(-90,{profile:true}).search();
  assert.equal(f.rightEyeOpacity,0);
  assert.equal(f.leftEyeOpacity,1);
  assert.equal(f.profileSpan,36);
});

test('does not scan large portraits, a full group or canceled uploads',async()=>{
  const {search,attempts}=fixture();
  const known={anchors:{leftEye:{x:70,y:50},rightEye:{x:190,y:50}}};
  assert.equal((await search([known])).length,0);
  assert.equal((await search([],{maxFaces:0})).length,0);
  assert.equal((await search([],{loadYuNet:async()=>null})).length,0);
  const ctl=new AbortController();
  ctl.abort();
  await assert.rejects(search([],{signal:ctl.signal}),{name:'AbortError'});
  assert.deepEqual(attempts,[]);
});
