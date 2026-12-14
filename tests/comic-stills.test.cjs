const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const api={};
new Function('window',fs.readFileSync(path.join(__dirname,'..','drawn-features.js'),'utf8'))(api);
const {comics,illustrated}=api.ClownDrawing;

// An independent drawing, deliberately different colors and proportions
// from the example. The only change between the two profiles is reflection.
function paper({pair=false,mirror=false,eyeless=false,missingLip=false,flat=false,cool=false}={}) {
  const width=190,height=160;
  const gray=new Uint8Array(width*height),data=new Uint8Array(gray.length*4);
  const white=[248,247,249],black=[12,9,16],face=cool?[36,135,180]:[100,178,65];
  const pigment=[182,72,82];
  for(let y=0;y<height;y++) for(let x=0;x<width;x++) {
    const u=mirror?width-x:x;
    let c=white;
    if(u>=10 && u<=(pair?174:121) && y>=14 && y<142) c=face;
    const eyeCenters=pair?[76,110]:[102];
    for(const cx of eyeCenters) if(!eyeless) {
      const dx=u-cx,dy=y-59;
      if(Math.abs(dx)<=16 && Math.abs(dy)<=11) c=flat?face:black;
      if(Math.abs(dx)<14 && Math.abs(dy)<9) c=white;
      if(Math.abs(dx-4)<5 && Math.abs(dy)<6) c=black;
    }
    if(!missingLip) {
      const dx=u-94,dy=y-101;
      if(Math.abs(dx)<=33 && Math.abs(dy)<=12) c=flat?face:black;
      if(Math.abs(dx)<=30 && Math.abs(dy)<=9) c=pigment;
      if(Math.abs(dx)<22 && !dy) c=black;
    }
    const i=y*width+x;
    data.set([...c,255],4*i);
    gray[i]=Math.round(.299*c[0]+.587*c[1]+.114*c[2]);
  }
  return {width,height,scale:1,image:{data},gray};
}

test('one outlined eye follows the direction of the drawn profile',()=>{
  for(const mirror of [true,false]) {
    const image=paper({mirror,cool:mirror});
    assert.ok(illustrated(image));
    const hits=comics(image,[]);
    assert.equal(hits.length,1);
    const f=hits[0];
    assert.ok(f.profile && f.inkLips.length);
    assert.equal(f.rightEyeOpacity,Number(!mirror));
    assert.equal(f.leftEyeOpacity,Number(mirror));
    assert.equal(f.noseOpacity,1);
    assert.equal(f.mouthOpacity,1);
    assert.ok(Math.abs(f.anchors.mouth.y-101)<1);
    assert.ok(f.anchors.nose.y>59 && f.anchors.nose.y<95);
    assert.equal(Object.keys(f.anchors).length,4);
  }
});

test('paired eyes replace a tilted estimate once and preserve an unrelated fit',()=>{
  const frame=paper({pair:true,cool:true});
  const prior={anchors:{mouth:{x:93,y:94}}};
  const other={anchors:{mouth:{x:7,y:14},leftEye:{x:2,y:4},rightEye:{x:15,y:6},nose:{x:8,y:10}}};
  const hits=comics(frame,[prior,other]);
  assert.equal(hits.length,2);
  assert.equal(hits[1],other);
  assert.ok(hits[0].inkLips && hits[0].inkEyes && !hits[0].profile);
  assert.ok(Math.abs(hits[0].anchors.leftEye.x-76)<1);
  assert.ok(Math.abs(hits[0].anchors.rightEye.x-110)<1);
  assert.equal(comics(frame,hits).length,2);
});

test('a white island, lip color or unoutlined patch alone cannot create a face',()=>{
  for(const options of [{eyeless:true},{missingLip:true},{flat:true}]) {
    const measured=[];
    assert.equal(comics(paper(options),measured),measured);
  }
});
