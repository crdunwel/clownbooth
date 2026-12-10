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

test('reflecting a dense profile restores contour indices, eye visibility, depth and original image coordinates', () => {
  runInNewContext(readFileSync(join(__dirname, '..', 'mesh.js'), 'utf8'), context);
  const {unreflectFace}=context.window.ClownMesh;
  const face=sideFace();
  face.mesh[145]=point(85,60,-22);face.mesh[159]=point(91,60,-22);
  face.mesh[386]=point(128,60,40);face.mesh[374]=point(130,60,40);
  face.mesh[1]=point(150,87,-15);
  face.mesh[13]=point(149,108);face.mesh[14]=point(150,112);
  face.blinkLeft=.75;face.blinkRight=.1;
  for (let i=468;i<478;i++) face.mesh[i]=point(50+i-468,44,6);
  const reflected=unreflectFace(face,400,300,200,150);
  assert.equal(reflected.mesh[263].x,400-2*face.mesh[33].x);
  assert.equal(reflected.mesh[263].z,2*face.mesh[33].z);
  assert.equal(reflected.mesh[476].x,400-2*face.mesh[469].x);
  assert.equal(reflected.mesh[477].y,2*face.mesh[472].y);
  assert.equal(reflected.blinkRight,face.blinkLeft);
  const originalFit=profileFromMesh(face,200,150);
  const mirroredFit=profileFromMesh(reflected,400,300);
  assert.deepEqual([mirroredFit.leftEyeOpacity,mirroredFit.rightEyeOpacity],
    [originalFit.rightEyeOpacity,originalFit.leftEyeOpacity]);
  const restored=unreflectFace(reflected,200,150,400,300);
  for (let i=0;i<478;i++) for (const axis of ['x','y','z']) assert.equal(restored.mesh[i][axis],face.mesh[i][axis]);
});


test('overlapping eyelids with strong measured depth still identify the near eye',()=>{
  const face=sideFace();
  // Both projected apertures have the same width at this angle.
  face.mesh[263]=point(91,60,42); face.mesh[362]=point(103,60,42);
  face.anchors.rightEye=point(97,60);
  face.mesh[33]=point(82,60,-20); face.mesh[133]=point(94,60,-20);
  const fit=profileFromMesh(face,200,150);
  assert.deepEqual([fit.leftEyeOpacity,fit.rightEyeOpacity],[1,0]);
});

test('an extra sparse face in a photo needs two distinct eyelids',async()=>{
  const width=180,height=120;
  const anchors={leftEye:point(116,55),rightEye:point(146,55),nose:point(132,70),mouth:point(130,83)};
  const known={anchors:{leftEye:point(22,55),rightEye:point(52,55),nose:point(37,69),mouth:point(37,81)}};
  const proposal={inferred:true,anchors}, picture={width,height};
  async function run(closedBands, measured=true) {
    const data=new Uint8ClampedArray(width*height*4).fill(220);
    for (const eye of [anchors.leftEye,anchors.rightEye]) {
      for (let x=eye.x-11;x<=eye.x+11;x++) for (let y=eye.y-2;y<=eye.y+(closedBands?2:13);y++) {
        data.fill(30,4*(y*width+x),4*(y*width+x)+3);
      }
    }
    const document={createElement(){return {getContext(){return {drawImage(){},getImageData(){return {width,height,data}}};}};}};
    const window={ClownMesh:{animationDetect:async()=>measured?[known]:[],sameFace:()=>false},
      ClownLandmarks:{detectMany:async()=>[]},ClownDrawing:{fit:(_frame,faces)=>[...faces,proposal]}};
    runInNewContext(readFileSync(join(__dirname,'..','photo.js'),'utf8'),{window,document});
    return window.ClownPhoto.animationFaces(picture);
  }
  assert.equal((await run(false)).length,1,'a pair of open-ended shadows is insufficient to add a person');
  assert.equal((await run(true)).length,2,'independently supported neighboring eyes survive');
  assert.equal((await run(false,false)).length,1,'an isolated sparse drawing keeps its usual fallback');
});

test('a flat silhouette is rejected only in sequence analysis, and low-light detail still counts',async()=>{
  const width=180,height=120;
  const anchors={leftEye:point(60,45),rightEye:point(90,45),nose:point(76,64),mouth:point(75,79)};
  const mesh=Array.from({length:478},()=>point(75,60,0));
  const dense={anchors,mesh};
  async function analyze(sample, sequence, face) {
    const data=new Uint8ClampedArray(width*height*4);
    for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
      const i=4*(y*width+x);
      data.fill(sample(x,y),i,i+3);
      data[i+3]=255;
    }
    const document={createElement(){return {getContext(){return {drawImage(){},getImageData(){return {width,height,data}}};}};}};
    const window={ClownMesh:{animationDetect:async()=>[face],sameFace:()=>false},
      ClownLandmarks:{detectMany:async()=>[]},ClownDrawing:{fit:(_frame,faces)=>faces}};
    runInNewContext(readFileSync(join(__dirname,'..','photo.js'),'utf8'),{window,document});
    return window.ClownPhoto.animationFaces({width,height},undefined,{sequence});
  }
  const flat=()=>8, opening=(x,y)=>Math.abs(x-76)<=9 && y>=56 && y<=88 ? 165 : 8;
  const drawnFace=(x,y)=>opening(x,y)===165 && y>73 ? 8 : opening(x,y);
  assert.equal((await analyze(flat,true,dense)).length,0,'blank black anatomy cannot seed a mesh track');
  assert.equal((await analyze(opening,true,dense)).length,0,'a bright background opening is not a nose');
  assert.equal((await analyze(drawnFace,true,dense)).length,1,'a dark mouth below a bright nose is not an opening');
  assert.equal((await analyze(flat,false,dense)).length,1,'still-path fallback is preserved');
  assert.equal((await analyze((x,y)=>9+(x*7+y*3)%24,true,dense)).length,1,'a real low-light texture is not a silhouette');
});

test('a second animation proposal on the same forehead does not become a new wearer',async()=>{
  const width=180,height=140;
  const anchors={leftEye:point(74,65),rightEye:point(102,65),nose:point(88,83),mouth:point(88,96)};
  const head={anchors,mesh:Array.from({length:478},()=>point(88,75))};
  const fake={inferred:true,anchors:{leftEye:point(76,37),rightEye:point(105,37),nose:point(94,56),mouth:point(89,68)}};
  const person={inferred:true,anchors:Object.fromEntries(Object.entries(fake.anchors).map(([k,p])=>[k,point(p.x+47,p.y)]))};
  const data=new Uint8ClampedArray(width*height*4).fill(200);
  for (const {anchors:{leftEye,rightEye}} of [fake,person]) for (const eye of [leftEye,rightEye]) {
    for (let y=eye.y-2;y<=eye.y+2;y++) for (let x=eye.x-8;x<=eye.x+8;x++) {
      data.fill(38,4*(y*width+x),4*(y*width+x)+3);
    }
  }
  const document={createElement(){return {getContext(){return {drawImage(){},getImageData(){return {width,height,data}}};}};}};
  const window={ClownMesh:{animationDetect:async()=>[head],sameFace:()=>false},ClownLandmarks:{detectMany:async()=>[]},
    ClownDrawing:{fit:(_frame,faces)=>[...faces,fake,person]}};
  runInNewContext(readFileSync(join(__dirname,'..','photo.js'),'utf8'),{window,document});
  const analyze=options=>window.ClownPhoto.animationFaces({width,height},undefined,options);
  assert.deepEqual(Array.from(await analyze({photographic:[head]})),[head,fake,person]);
  assert.deepEqual(Array.from(await analyze({photographic:[head],sequence:true})),[head,person]);
  assert.deepEqual(Array.from(await analyze({sequence:true})),[head,fake,person]);
});
