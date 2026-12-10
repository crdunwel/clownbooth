const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {runInNewContext} = require('node:vm');

const source = readFileSync(join(__dirname,'..','photo.js'),'utf8');
const anchors = {leftEye:{x:50,y:45},rightEye:{x:80,y:45},nose:{x:65,y:69},mouth:{x:65,y:79}};

function animationWithInk(face, texture) {
  const width=180,height=120;
  const data=new Uint8ClampedArray(4*width*height);
  for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
    const n=4*(y*width+x);
    const hatched=texture && x>=59 && x<=71 && y>=51 && y<=63 && y%2===0;
    const value=y<16 || hatched ? 0 : 255;
    data.fill(value,n,n+3);
    data[n+3]=255;
  }
  const document={createElement:()=>({getContext:()=>({drawImage(){},getImageData:()=>({width,height,data})})})};
  const window={location:{search:''},
    ClownMesh:{animationDetect:async()=>[]},
    ClownLandmarks:{detectMany:async()=>[]},
    ClownDrawing:{fit:()=>[face]}};
  runInNewContext(source,{window,document,URLSearchParams,performance});
  return options=>window.ClownPhoto.animationFaces({width,height},new AbortController().signal,options);
}

test('motion-only line-art check rejects hatched hair proposals while keeping smooth ink faces',async()=>{
  const sparse={inferred:true,anchors,inkEyes:[{rx:.2,ry:.15},{rx:.2,ry:.15}]};
  const withHatching=animationWithInk(sparse,true);
  assert.equal((await withHatching({sequence:true})).length,0);
  assert.equal((await withHatching({sequence:false}))[0],sparse);
  assert.equal((await animationWithInk(sparse,false)({sequence:true}))[0],sparse);
  const confirmed={...sparse,inkLips:[[{x:-.3,y:0},{x:.3,y:0},{x:0,y:.08}]]};
  assert.equal((await animationWithInk(confirmed,true)({sequence:true}))[0],confirmed);
});
