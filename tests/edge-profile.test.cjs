const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const script = fs.readFileSync(path.join(__dirname,'..','edge-profile.js'),'utf8');

// A sparse detector straddles one visible eye on an otherwise rejected face.
function run(turn, {contour=true, reflection=true, confidence=.96}={}) {
  const center=190, scale=1.5;
  const position=(u,v)=>({x:center+u*scale*turn,y:center+v*scale});
  const anchors={
    leftEye:position(-24*turn,0), rightEye:position(24*turn,0),
    nose:position(38,28), mouth:position(29,62)
  };
  const ctx={
    setTransform(a,b,c,d,e,f) { this.inverse=(x,y)=>({x:(x-e)/a,y:(y-f)/d}); },
    drawImage(){},
    getImageData(x0,y0,w,h) {
      const data=new Uint8ClampedArray(w*h*4);
      for (let y=0;y<h;y++) for (let x=0;x<w;x++) {
        const p=this.inverse(x,y);
        const u=(p.x-center)*turn/scale, v=(p.y-center)/scale;
        const edge=contour ? 51-.03*(v-22)**2 : 51;
        let brightness=u<edge ? 175 : 45;
        if (Math.hypot((u-4)/14,(v+2)/7)<1) brightness=50;
        if (reflection && Math.hypot(u-4,v+2)<2) brightness=205;
        data.set([brightness,brightness,brightness,255],4*(w*y+x));
      }
      return {data};
    }
  };
  const document={createElement:()=>({getContext:()=>ctx})};
  const window={};
  vm.runInNewContext(script,{window,document});
  return window.ClownEdgeProfile.recover({},[{anchors,confidence,inferred:true}]);
}

test('side sighting follows the visible eye and stays inside the nose outline in either direction',()=>{
  for (const turn of [1,-1]) {
    const [face]=run(turn);
    assert.ok(face?.profile);
    assert.equal(face.leftEyeOpacity,Number(turn>0));
    assert.equal(face.rightEyeOpacity,Number(turn<0));
    assert.equal(face.noseOpacity,1);
    assert.equal(face.mouthOpacity,0);
    const eye=face.anchors[turn>0?'leftEye':'rightEye'];
    assert.ok(Math.abs(eye.x-(190+turn*6))<4);
    assert.ok(Math.abs(eye.y-187)<4);
    const offset=(face.anchors.nose.x-eye.x)*turn;
    assert.ok(offset>40 && offset<70);
    assert.ok(face.anchors.nose.y>eye.y);
  }
});

test('a plain edge, missing eye evidence or weak proposal remains unpainted',()=>{
  assert.equal(run(1,{contour:false}).length,0);
  assert.equal(run(-1,{reflection:false}).length,0);
  assert.equal(run(1,{confidence:.72}).length,0);
});
