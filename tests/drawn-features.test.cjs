const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {runInNewContext} = require('node:vm');

const context = {window:{}};
runInNewContext(readFileSync(join(__dirname, '..', 'drawn-features.js'), 'utf8'), context);
const {fit} = context.window.ClownDrawing;

// Independently drawn flat-color subjects. sourcePoint is also the ground
// truth for the edit handles; positive contours must stay on the lip pigment.
function scene({turn=0, mirror=false, scale=1, kind='muzzle', lip=[169,71,96]} = {}) {
  const width=180, height=160, cs=Math.cos(turn), sn=Math.sin(turn);
  const data=new Uint8Array(width*height*4), gray=new Uint8Array(width*height);
  const pigment=new Set();
  const sourcePoint=(u,v)=>({x:86+scale*((mirror?-u:u)*cs-v*sn),y:93+scale*((mirror?-u:u)*sn+v*cs)});
  const bg=[48,49,67], head=[236,220,171], pen=[27,26,36], white=[245,240,222];
  const full=kind==='portrait', missing=kind==='button' || kind==='ear';
  for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
    const dx=(x+.5-86)/scale,dy=(y+.5-93)/scale;
    const u=(dx*cs+dy*sn)*(mirror?-1:1),v=-dx*sn+dy*cs;
    let col=bg;
    if (kind==='screen') {
      if (Math.abs(u)<35 && Math.abs(v)<52) col=pen;
      if (Math.abs(u)<31 && Math.abs(v)<42) col=[56,57,65];
      if (Math.abs(u)<27 && Math.abs(v-5*Math.sin(.35*u))<1.2) col=lip;
      if (Math.abs(u)<24 && v>12 && v<40 && Math.floor(v)%7===1) col=white;
    } else {
      if (full ? (u/55)**2+((v+18)/68)**2<1 : ((u-17)/26)**2+((v+6)/33)**2<1) col=head;
      for (const [cx,cy,rx,ry] of [[-17,-33,12,8],[20,-27,14,9]]) if (full) {
        const d=((u-cx)/rx)**2+((v-cy)/ry)**2;
        if (d<1) col=pen;
        if (d<.75) col=white;
        if (((u-cx)/(rx*.47))**2+((v-cy)/(ry*.7))**2<1) col=pen;
      }
      const width=full?29:15;
      const boundary=(u/width)**2+((v-.09*u)/(full?9:11))**2;
      if (boundary<1) col=pen;
      if (boundary<.72) {
        col=lip;
        if (!missing && u<width*.6 && Math.abs(v+.9-.08*u)<1.55) col=pen;
      }
      if (full && u>-6 && u<-3 && v>-2 && v<27) col=white; // foreground straw
      if (kind==='ear' && u>5 && u<8 && v>-3 && v<3) col=pen;
    }
    const i=y*width+x;
    data.set([...col,255],i*4);
    gray[i]=Math.round(.299*col[0]+.587*col[1]+.114*col[2]);
    if (col===lip) pigment.add(i);
  }
  return {frame:{width,height,gray,image:{data},scale:1},pigment,sourcePoint};
}

function pointInRing(x,y,ring) {
  let inside=false;
  for (let i=0,j=ring.length-1;i<ring.length;j=i++) {
    const a=ring[i],b=ring[j];
    if ((a.y>y)!==(b.y>y) && x<(b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x) inside=!inside;
  }
  return inside;
}

function checkPigment(fit, sample) {
  const a=fit.anchors, dx=a.rightEye.x-a.leftEye.x,dy=a.rightEye.y-a.leftEye.y,span2=dx*dx+dy*dy;
  let covered=0;
  for (let y=0;y<sample.frame.height;y++) for(let x=0;x<sample.frame.width;x++) {
    const px=x+.5-a.mouth.x, py=y+.5-a.mouth.y;
    const u=(px*dx+py*dy)/span2,v=(py*dx-px*dy)/span2;
    const ink=fit.inkLips.reduce((inside,r)=>pointInRing(u,v,r)!==inside,false);
    if (ink) {
      assert.ok(sample.pigment.has(y*sample.frame.width+x),'edits must spare outline, crease and straw');
      covered++;
    }
  }
  assert.ok(covered>=.9*sample.pigment.size,'the outline covers both lip lobes');
}

test('both eyes and the inked mouth follow a stylized face at different scales and rolls', () => {
  for (const config of [{turn:.22},{turn:-.19,scale:.78},{turn:.13,scale:1.2,lip:[115,61,86]}]) {
    const sample=scene({...config,kind:'portrait'}), p=sample.sourcePoint;
    const sparse={anchors:{leftEye:p(-12,-31),rightEye:p(25,-26),nose:p(4,-11),mouth:p(-3,3)}};
    const [result]=fit(sample.frame,[sparse]);
    assert.ok(result.inkEyes?.every(Boolean));
    const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
    assert.ok(dist(result.anchors.leftEye,p(-17,-33))<2.8);
    assert.ok(dist(result.anchors.rightEye,p(20,-27))<2.8);
    checkPigment(result,sample);
    const dense={...sparse,mesh:Array(478).fill({x:0,y:0})};
    assert.equal(fit(sample.frame,[dense])[0],dense);
  }
});

test('isolated visible lips on a turned muzzle leave the eyes and nose bare', () => {
  for (const config of [{},{mirror:true},{turn:.12,scale:1.2},{turn:-.15,mirror:true,scale:.81}]) {
    const sample=scene(config),results=fit(sample.frame,[]);
    assert.equal(results.length,1);
    const face=results[0];
    assert.deepEqual([face.leftEyeOpacity,face.rightEyeOpacity,face.noseOpacity,face.mouthOpacity],[0,0,0,1]);
    checkPigment(face,sample);
  }
});

test('an outlined button, ear and stock-chart screen cannot establish a mouth', () => {
  for (const kind of ['button','ear','screen']) for (const mirror of [true,false]) {
    assert.equal(fit(scene({kind,mirror}).frame,[]).length,0,kind);
  }
});

test('low-chroma flecks in a measured lip receive paint while the ink crease and straw stay bare', () => {
  const sample=scene({kind:'portrait',turn:.2,lip:[106,68,63]});
  for (const i of sample.pigment) {
    const x=i%sample.frame.width, y=Math.floor(i/sample.frame.width);
    if ((Math.floor(x/2)+2*Math.floor(y/2))%5===2) {
      sample.frame.image.data.set([88,69,65],4*i);
      sample.frame.gray[i]=74;
    }
  }
  const p=sample.sourcePoint, hints=[{anchors:{leftEye:p(-17,-33),rightEye:p(20,-27),nose:p(4,-11),mouth:p(-3,3)}}];
  const [face]=fit(sample.frame,hints);
  assert.ok(face.inkLips);
  checkPigment(face,sample);
});

test('a change in lip shading preserves the mouth guide, crease and foreground straw', () => {
  for (const mirror of [false,true]) for (const turn of [-.18,.2]) {
    const guides=[];
    for (const side of [1,-1]) {
      const sample=scene({kind:'portrait',turn,mirror,lip:[106,68,63]});
      const {width,image,gray}=sample.frame;
      // The animated light alternates sides. Ink, anatomy and straw stay put.
      for (const i of sample.pigment) {
        const x=i%width;
        if ((x-86)*side>6 && x%3!==0) {
          image.data.set([80,65,61],4*i);
          gray[i]=69;
        }
      }
      const p=sample.sourcePoint;
      const [face]=fit(sample.frame,[{anchors:{
        leftEye:p(-16,-35),rightEye:p(19,-25),nose:p(4,-11),mouth:p(1,2)
      }}]);
      assert.ok(face.inkLips);
      checkPigment(face,sample);
      guides.push(face.anchors.mouth);
    }
    assert.ok(Math.hypot(guides[0].x-guides[1].x,guides[0].y-guides[1].y)<1);
  }
});
