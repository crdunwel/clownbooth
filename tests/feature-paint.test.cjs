const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {runInNewContext} = require('node:vm');

const paint = readFileSync(join(__dirname, '../paint.js'),'utf8');
const anchors = {leftEye:{x:34,y:40},rightEye:{x:62,y:41},nose:{x:49,y:56},mouth:{x:50,y:72}};

test('hiding the last visible feature leaves the source untouched, and restoring it follows detector visibility', () => {
  let layers = 0;
  const window = {ClownMaterial:{apply(){layers++;}}};
  runInNewContext(paint,{window,Path2D:class {}});
  const measured = {profile:true,leftEyeOpacity:1,rightEyeOpacity:0,noseOpacity:0,mouthOpacity:0};
  const draw = hiddenFeatures => window.ClownPaint.draw({},anchors,'classic',1,{hiddenFeatures},measured);
  draw({leftEye:true});
  assert.equal(layers,0);
  draw({});
  assert.equal(layers,1);
  draw({rightEye:true});
  assert.equal(layers,2);
  const hiddenFeatures = {leftEye:true,rightEye:true,nose:true,mouth:true};
  window.ClownPaint.draw({},anchors,'pierrot',1,{hiddenFeatures});
  assert.equal(layers,2);
});

test('a cropped eye stamp uses its lid width on either edge and still honors manual size', () => {
  const scales = [];
  const layer = {globalAlpha:1, save(){}, restore(){}, translate(){}, transform(){}, fill(){},
    scale(x,y){scales.push([x,y]);}};
  const window = {ClownMaterial:{apply(ctx,area,draw){draw(layer);}}};
  runInNewContext(paint,{window,Path2D:class {}});
  const profile = {profile:true,profileSpan:28,noseOpacity:0,mouthOpacity:0,croppedEyeReach:.30};
  for (const [i,key] of ['leftEye','rightEye'].entries()) {
    window.ClownPaint.draw({},anchors,'classic',1,{[key]:.75},
      {...profile,leftEyeOpacity:1-i,rightEyeOpacity:i});
    const [x,y] = scales.pop();
    assert.ok(Math.abs(x-(i ? 1 : -1)*.75*.60/.435)<1e-6);
    assert.equal(y,.75);
    assert.equal(scales.length,0);
  }
});

test('a feature transform fixes its guide and stays inside that paint layer and outside the pupil clip', () => {
  const a = {leftEye:{x:20,y:22},rightEye:{x:60,y:22},nose:{x:40,y:38},mouth:{x:42,y:54}};
  const xy = {leftEye:[-.5,0],rightEye:[.5,0],nose:[0,.4],mouth:[.05,.8]};
  const ops = [], stack = [];
  let transforms = [];
  const layer = {globalAlpha:1,
    save(){stack.push(transforms.slice());}, restore(){transforms=stack.pop();},
    transform(...m){transforms.push(m);}, translate(){}, scale(){}, rotate(){},
    fill(){ops.push({color:this.fillStyle,transforms:[...transforms]});},
    clip(){ops.push({color:'pupil clip',transforms:[...transforms]});},
    drawImage(){ops.push({color:'nose brush',transforms:[...transforms]});}
  };
  const ctx = {createImageData(w,h){return {data:new Uint8ClampedArray(w*h*4)};},putImageData(){}};
  const window = {ClownMaterial:{apply(ctx,area,draw){draw(layer);}}};
  runInNewContext(paint,{window,document:{createElement:()=>({getContext:()=>ctx})},
    Path2D:class {rect(){} ellipse(){} moveTo(){} lineTo(){} closePath(){}}});
  const ink = {inkLips:[[{x:-.25,y:0},{x:0,y:-.1},{x:.25,y:0},{x:0,y:.1}]],
    inkEyes:[{rx:.1,ry:.1},{rx:.1,ry:.1}]};
  for (const [key,[x,y]] of Object.entries(xy)) {
    ops.length=0;
    window.ClownPaint.draw({},a,'classic',1,{hiddenFeatures:{cheeks:true},
      featureTransforms:{[key]:{rotation:30,skew:-18}}},ink);
    const affected = ops.filter(op=>op.transforms.length===2);
    const colors = [...new Set(affected.map(op=>op.color))];
    assert.deepEqual(colors,key==='nose' ? ['nose brush'] : key==='mouth' ? ['#d02443'] : ['#087e93','#178ea1']);
    const [aa,b,c,d,e,f] = affected[0].transforms[1];
    assert.ok(Math.abs(aa*x+c*y+e-x)<1e-10 && Math.abs(b*x+d*y+f-y)<1e-10);
    assert.ok(Math.abs(b-.5)<1e-10 && Math.abs(c-(Math.cos(Math.PI/6)*Math.tan(-Math.PI/10)-.5))<1e-10);
    assert.ok(ops.filter(op=>op.color==='pupil clip').every(op=>op.transforms.length===1));
    if (key.endsWith('Eye')) {
      const peaks=ops.filter(op=>op.color==='#087e93');
      assert.equal(peaks.filter(op=>op.transforms.length===2).length,2);
      assert.equal(peaks[0].transforms.length,key==='leftEye' ? 2 : 1);
    }
  }
});

test('a folded profile jaw does not crop the near brow or expose the pupil to pigment', () => {
  // Screen-space mesh fixture: the jaw folds left of the eye, while the
  // measured near temple, orbital ridge and cheek surround the visible lid.
  const mesh=Array.from({length:478},()=>({x:20,y:40,z:0}));
  const point=(i,x,y)=>{mesh[i]={x,y,z:0};};
  point(10,25,18);point(152,20,85);
  for(const i of [299,333,298]) point(i,i===299 ? 43 : 66,27);
  point(346,43,67);point(349,66,66);
  for(const [row,dy] of [[[263,466,388,387,386,385,384,398,362],-2],
                         [[263,249,390,373,374,380,381,382,362],2]]) {
    row.forEach((i,k)=>point(i,49+1.5*k,50+dy*Math.sin(k*Math.PI/8)));
  }
  const a={leftEye:{x:45,y:50},rightEye:{x:55,y:50},nose:{x:40,y:69},mouth:{x:42,y:81}};
  class Path {
    polygons=[];
    moveTo(x,y){this.polygons.push([[x,y]]);}
    lineTo(x,y){this.polygons.at(-1).push([x,y]);}
    closePath(){}
    rect(x,y,w,h){this.polygons.push([[x,y],[x+w,y],[x+w,y+h],[x,y+h]]);}
    contains(x,y){
      let inside=false;
      for (const points of this.polygons) for(let i=0,j=points.length-1;i<points.length;j=i++) {
        const [ax,ay]=points[i],[bx,by]=points[j];
        if ((ay>y)!==(by>y) && x<(bx-ax)*(y-ay)/(by-ay)+ax) inside=!inside;
      }
      return inside;
    }
  }
  let clips=[],stencil;
  const stack=[],layer={globalAlpha:1,save(){stack.push(clips.slice());},restore(){clips=stack.pop();},
    translate(){},scale(){},rotate(){},transform(){},clip(path){clips.push(path);},
    fill(){if(this.fillStyle==='#087e93')stencil=[...clips];}};
  const window={ClownMesh:{warp:()=>mesh},ClownMaterial:{apply(ctx,area,draw){draw(layer);}}};
  runInNewContext(paint,{window,Path2D:Path});
  window.ClownPaint.draw({},a,'classic',1,{profile:true,profileSpan:50,leftEyeOpacity:0,rightEyeOpacity:1,
    noseOpacity:0,mouthOpacity:0,hiddenFeatures:{cheeks:true}},{mesh,anchors:a});
  // In face coordinates, the eye is at (.1,0); the brow is eight pixels higher.
  assert.ok(stencil?.every(p=>p.contains(.1,-.16)),'the visible brow is reachable');
  assert.ok(stencil.some(p=>!p.contains(.1,0)),'the pupil stays clear');
  assert.ok(stencil.some(p=>!p.contains(1.1,-.16)),'paint cannot escape the measured orbital surface');
});

test('a turning animation can use the measured nose outside the jaw outline without changing stills', () => {
  const a={leftEye:{x:50,y:48},rightEye:{x:81,y:48},nose:{x:48,y:65},mouth:{x:56,y:82}};
  const mesh=Array.from({length:478},()=>({x:68,y:49,z:0}));
  for (const [i,x,y] of [[10,62,27],[152,62,89],[234,57,54],[454,78,54],[4,47,64],[98,54,67],
    [327,53,67],[326,52,66],[294,51,69],[278,53,71],[279,55,69]]) mesh[i]={x,y,z:0};
  let clip, brushClip;
  const layer={globalAlpha:1,save(){},restore(){},translate(){},transform(){},rotate(){},scale(){},
    createRadialGradient(){return {addColorStop(){}};},fillRect(){},
    clip(path,rule){clip=rule ?? 'local surface';},drawImage(){brushClip=clip;}};
  const ctx={createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),putImageData(){}};
  const window={ClownMesh:{warp:()=>mesh},ClownMaterial:{apply(context,area,draw){draw(layer);}}};
  runInNewContext(paint,{window,document:{createElement:()=>({getContext:()=>ctx})},
    Path2D:class {moveTo(){} lineTo(){} closePath(){}}});
  for (const sequence of [false,true]) {
    const sizes={sequence,hiddenFeatures:{leftEye:true,rightEye:true,mouth:true,cheeks:true}};
    window.ClownPaint.draw({},a,'pierrot',1,sizes,{mesh,anchors:a});
    assert.equal(brushClip,sequence ? 'local surface' : 'evenodd');
  }
});

class PolygonPath {
  polygons=[];
  moveTo(x,y){this.polygons.push([[x,y]]);}
  lineTo(x,y){this.polygons.at(-1).push([x,y]);}
  quadraticCurveTo(_,__,x,y){this.lineTo(x,y);}
  closePath(){}
  rect(x,y,w,h){this.polygons.push([[x,y],[x+w,y],[x+w,y+h],[x,y+h]]);}
  contains(x,y,rule){
    let winding=0;
    for (const polygon of this.polygons) for(let i=0,j=polygon.length-1; i<polygon.length; j=i++) {
      const [ax,ay]=polygon[i],[bx,by]=polygon[j];
      if ((ay>y)!==(by>y) && x<(bx-ax)*(y-ay)/(by-ay)+ax) winding+=by>ay ? 1 : -1;
    }
    return rule==='evenodd' ? winding%2!==0 : winding!==0;
  }
}

test('a three-quarter still reaches the measured nose and far lip without painting the background or mouth opening', () => {
  const a={leftEye:{x:35,y:40},rightEye:{x:75,y:40},nose:{x:72,y:59},mouth:{x:55,y:72}};
  const mesh=Array.from({length:478},()=>({x:50,y:50,z:0}));
  const point=(i,x,y)=>{mesh[i]={x,y,z:0};};
  const oval=[10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,
    152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109];
  oval.forEach((i,k)=>{
    const angle=2*Math.PI*k/oval.length;
    point(i,50+18*Math.sin(angle),55-35*Math.cos(angle));
  });
  for (const [i,x,y] of [[168,57,40],[4,71,53],[1,72,59],[2,69,64],[98,63,62],[327,78,60]]) point(i,x,y);
  const rows=[
    [[61,185,40,39,37,0,267,269,270,409,291], 42,76,-6],
    [[61,146,91,181,84,17,314,405,321,375,291], 42,76,8],
    [[78,191,80,81,82,13,312,311,310,415,308], 44,74,-3],
    [[78,95,88,178,87,14,317,402,318,324,308], 44,74,4]
  ];
  for (const [indices,left,right,height] of rows) indices.forEach((i,k)=>{
    const t=k/(indices.length-1);
    point(i,left+(right-left)*t,72+height*Math.sin(Math.PI*t));
  });
  let clips=[],noseClip,mouthClip;
  const stack=[],layer={globalAlpha:1,save(){stack.push(clips.slice());},restore(){clips=stack.pop();},
    translate(){},scale(){},rotate(){},transform(){},clip(path,rule){clips.push([path,rule]);},
    createRadialGradient(){return {addColorStop(){}};},fillRect(){},
    fill(){if(this.fillStyle==='#d02443')mouthClip=[...clips];},drawImage(){noseClip=[...clips];}};
  const ctx={createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),putImageData(){}};
  const window={ClownMesh:{warp:()=>mesh},ClownMaterial:{apply(context,area,draw){draw(layer);}}};
  runInNewContext(paint,{window,Path2D:PolygonPath,document:{createElement:()=>({getContext:()=>ctx})}});
  window.ClownPaint.draw({},a,'classic',1,{hiddenFeatures:{leftEye:true,rightEye:true,cheeks:true}},{mesh,anchors:a});
  const reachable=(mask,x,y)=>mask.every(([path,rule])=>path.contains((x-55)/40,(y-40)/40,rule));
  assert.ok(reachable(noseClip,72,59),'the nose tip is reachable beyond the projected face oval');
  assert.ok(!reachable(noseClip,82,59),'the nose mask stops at the measured surface');
  assert.ok(reachable(mouthClip,71,75),'the far lower lip is reachable beyond the projected face oval');
  assert.ok(!reachable(mouthClip,60,72),'the opening remains clear');
  assert.ok(!reachable(mouthClip,79,74),'the mouth mask stops at the jaw and lip');
});

test('the far under-eye paint reaches the measured cheek while the pupil and background stay clear', () => {
  const a={leftEye:{x:37,y:40},rightEye:{x:77,y:40},nose:{x:64,y:61},mouth:{x:58,y:76}};
  const mesh=Array.from({length:478},()=>({x:52,y:57,z:0}));
  const point=(i,x,y)=>{mesh[i]={x,y,z:0};};
  const oval=[10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,
    152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109];
  oval.forEach((i,k)=>{
    const angle=2*Math.PI*k/oval.length;
    point(i,49+21*Math.sin(angle),54-35*Math.cos(angle));
  });
  const rows=[
    [[33,246,161,160,159,158,157,173,133],29,-3],
    [[33,7,163,144,145,153,154,155,133],29,4],
    [[263,466,388,387,386,385,384,398,362],69,-3],
    [[263,249,390,373,374,380,381,382,362],69,4]
  ];
  for (const [indices,left,height] of rows) indices.forEach((i,k)=>{
    const t=k/(indices.length-1);
    point(i,left+16*t,40+height*Math.sin(Math.PI*t));
  });
  for (const [i,x,y] of [[347,82,53],[348,78,56],[349,74,55],[350,70,52],[355,67,51],[465,67,44]]) {
    point(i,x,y);
  }

  let clips=[];
  const stack=[],underEyes=[];
  const layer={globalAlpha:1,save(){stack.push(clips.slice());},restore(){clips=stack.pop();},
    translate(){},scale(){},rotate(){},transform(){},clip(path,rule){clips.push([path,rule]);},
    fill(){if(this.fillStyle==='#178ea1')underEyes.push(clips.slice());}};
  const window={ClownMesh:{warp:()=>mesh},ClownMaterial:{apply(ctx,area,draw){draw(layer);}}};
  runInNewContext(paint,{window,Path2D:PolygonPath});
  window.ClownPaint.draw({},a,'classic',1,{hiddenFeatures:{nose:true,mouth:true,cheeks:true}},{mesh,anchors:a});
  const [near,,far]=underEyes;
  const reachable=(mask,x,y)=>mask.every(([path,rule])=>path.contains((x-57)/40,(y-40)/40,rule));
  assert.ok(reachable(far,77,50),'the far under-eye area outside the face oval is reachable');
  assert.ok(!reachable(far,77,40),'the far pupil stays clear');
  assert.ok(!reachable(far,37,40),'the other pupil stays clear');
  assert.ok(!reachable(far,90,51),'paint stops before the background');
  assert.ok(reachable(near,37,50),'the near under-eye area is still reachable');
  assert.ok(!reachable(near,77,50),'the near paint keeps its original face clip');
});

test('still paint respects a broad blue mask without mistaking lipstick or fabric below the chin for a cover', () => {
  const anchors={leftEye:{x:35,y:40},rightEye:{x:75,y:40},nose:{x:55,y:57},mouth:{x:55,y:72}};
  const mesh=Array.from({length:478},()=>({x:55,y:54,z:0}));
  const oval=[10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,
    152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109];
  oval.forEach((i,k)=>{
    const angle=2*Math.PI*k/oval.length;
    mesh[i]={x:55+32*Math.sin(angle),y:55-40*Math.cos(angle),z:0};
  });
  mesh[61]={x:44,y:72,z:0};
  mesh[291]={x:66,y:72,z:0};

  let clips=[],washMask,top,bottom;
  const stack=[], stamps=new Set();
  const layer={globalAlpha:1,save(){stack.push(clips.slice());},restore(){clips=stack.pop();},
    translate(){},scale(){},rotate(){},transform(){},clip(path,rule){clips.push([path,rule]);},
    createRadialGradient(){return {addColorStop(){}};},fillRect(){washMask=clips.slice();},stroke(){},
    fill(){stamps.add(this.fillStyle);},drawImage(){stamps.add('nose');}};
  const sample=(x,y)=>x>=26 && x<=84 && y>=top && y<=bottom ? [118,192,216] : [181,127,100];
  const window={ClownMesh:{warp:()=>mesh},ClownForeheadMask:{detect(){}},ClownTongueMask:{detect(){}},
    ClownLensMask:{detect:()=>[]},
    ClownMaterial:{apply(context,area,paint){paint(layer,null,sample);}}};
  const brush={createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),putImageData(){}};
  runInNewContext(paint,{window,Path2D:PolygonPath,document:{createElement:()=>({getContext:()=>brush})}});
  for (const [start,end,mouth,nose] of [[52,95,false,false],[66,95,false,true],[81,95,true,true],[68,75,true,true]]) {
    top=start;
    bottom=end;
    stamps.clear();
    window.ClownPaint.draw({},anchors,'classic',1,{hiddenFeatures:{cheeks:true}},{mesh,anchors},{});
    assert.ok(stamps.has('#087e93'),'eye paint remains available');
    assert.equal(stamps.has('#d02443'),mouth);
    assert.equal(stamps.has('nose'),nose);
    const washable=(x,y)=>washMask.every(([path,rule])=>path.contains((x-55)/40,(y-40)/40,rule));
    assert.ok(washable(55,48),'exposed upper skin retains the base');
    assert.equal(washable(55,73),mouth,'the base stays off verified fabric');
  }
});
