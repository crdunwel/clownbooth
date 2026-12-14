(() => {
  'use strict';

  const eyeSpan = face => Math.hypot(face.anchors.rightEye.x-face.anchors.leftEye.x,
    face.anchors.rightEye.y-face.anchors.leftEye.y);
  const midpoint = (a,b) => ({ x:(a.x+b.x)/2, y:(a.y+b.y)/2 });
  const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
  const hasInk = face => Boolean(face.inkLips?.length || face.inkEyes?.some(Boolean));

  function agrees(anchors, other, radius) {
    return distance(anchors.nose,other.nose) < radius && distance(anchors.mouth,other.mouth) < radius &&
      distance(midpoint(anchors.leftEye,anchors.rightEye),midpoint(other.leftEye,other.rightEye)) < radius;
  }

  function supports(face, proposals) {
    const radius = eyeSpan(face)*.5;
    return proposals.some(other=>agrees(face.anchors,other.anchors,radius));
  }

  function hasStrongSparseSupport(face, proposals) {
    if (face.mesh || face.profile) return false;
    // A sparse fit has already passed the local eyelid check. Require that
    // the same nose and mouth repeat across the detector's differently framed
    // views, or that its original proposal was exceptionally strong.
    const radius = eyeSpan(face)*.30;
    const strong = proposals.filter(other=>other.confidence>=.98 &&
      distance(face.anchors.nose,other.anchors.nose)<radius && distance(face.anchors.mouth,other.anchors.mouth)<radius);
    return strong.length>=2 || strong.some(other=>other.confidence>=.99);
  }

  function measuredProfile(face, source) {
    if (!face.mesh || !face.profile || !(face.profileSpan>=8)) return false;
    const {leftEye,rightEye,nose,mouth} = face.anchors;
    const eye = face.leftEyeOpacity ? leftEye : rightEye;
    const inside = ({x,y})=>x>=0 && x<source.width && y>=0 && y<source.height;
    return [eye,nose,mouth].every(inside) && distance(eye,nose)>=.24*face.profileSpan &&
      distance(nose,mouth)>=.19*face.profileSpan;
  }

  function supportsYuNet(face, hits, project = point => point) {
    const { anchors } = face;
    const span = eyeSpan(face);
    return hits.some(({nose,eyes,mouthCorners,box,confidence})=>{
      if (!(confidence>=.9) || !nose || !box || eyes?.length!==2 || mouthCorners?.length!==2) return false;
      const center = project(midpoint(eyes[0],eyes[1]));
      const mouth = project(midpoint(mouthCorners[0],mouthCorners[1]));
      const height = distance(project(box),project({x:box.x,y:box.y+box.height}));
      const tolerance = Math.max(span*.64,Math.min(span*.86,height*.18));
      return distance(anchors.nose,project(nose))<tolerance &&
        distance(midpoint(anchors.leftEye,anchors.rightEye),center)<Math.max(tolerance,span*.76) &&
        distance(anchors.mouth,mouth)<Math.max(tolerance,span*.75);
    });
  }

  function crop(source, face, scale, roll = 0, size = 160) {
    const anchors = face.anchors;
    const center = midpoint(midpoint(anchors.leftEye,anchors.rightEye),midpoint(anchors.nose,anchors.mouth));
    const side = Math.max(26,eyeSpan(face)*scale);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const c = Math.cos(roll), s = Math.sin(roll), zoom = size/side, middle = size/2;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(c*zoom,-s*zoom,s*zoom,c*zoom,middle-(center.x*c+center.y*s)*zoom,middle-(-center.x*s+center.y*c)*zoom);
    ctx.drawImage(source,0,0);
    return {canvas,project:p=>({x:center.x+((p.x-middle)*c-(p.y-middle)*s)/zoom,
      y:center.y+((p.x-middle)*s+(p.y-middle)*c)/zoom}),
      unproject:(x,y)=>({x:middle+((x-center.x)*c+(y-center.y)*s)*zoom,y:middle+(-(x-center.x)*s+(y-center.y)*c)*zoom})};
  }

  async function confirmsNormalizedCrop(source, face, proposals, signal) {
    const detector = window.ClownLandmarks;
    const span = eyeSpan(face);
    if (!detector || !face.mesh || span < 30) return false;
    const {leftEye,rightEye} = face.anchors;
    const roll = Math.atan2(rightEye.y-leftEye.y,rightEye.x-leftEye.x);
    const tilted = Math.abs(roll) > .40;
    const repeated = proposals.filter(other=>other.confidence>=.87 && agrees(face.anchors,other.anchors,span*.48)).length >= 2;
    if (!tilted && !repeated) return false;

    // A badly tilted crop can hide the structures that the sparse detectors
    // use. If leveling it restores those structures, also require all four
    // dense points to land in the same place across the two views.
    const view = crop(source,face,tilted ? 6.2 : 4.4,tilted ? roll : 0,256);
    const nearby = (other, tolerance) => Object.keys(face.anchors).every(key=>
      distance(face.anchors[key],view.project(other.anchors[key])) < span*tolerance);
    const meshes = await window.ClownMesh.detect(view.canvas,'FRAME',undefined,signal);
    if (!meshes.some(other=>nearby(other,.13))) return false;
    if (repeated) return true;
    const sparse = await detector.detectMany(view.canvas,{search:false,signal});
    return sparse.some(other=>other.confidence>=.96 && nearby(other,.28));
  }

  function visibleTiltedFit(face) {
    const {leftEye,rightEye,nose} = face.anchors;
    const roll = Math.atan2(rightEye.y-leftEye.y,rightEye.x-leftEye.x);
    if (Math.abs(roll)<=.40) return face;
    const limit = .22*eyeSpan(face);
    // Seen from below, the bridge can be mistaken for the far eyelid.
    const overlap = ['leftEye','rightEye'].find(key=>distance(face.anchors[key],nose)<limit);
    return overlap ? {...face,[overlap+'Opacity']:0} : face;
  }

  function photoView(source, angle = 0, mirror = false) {
    const scale = Math.min(1,480/Math.max(source.width,source.height));
    const c = Math.cos(angle), s = Math.sin(angle);
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(scale*(Math.abs(c)*source.width+Math.abs(s)*source.height));
    canvas.height = Math.ceil(scale*(Math.abs(s)*source.width+Math.abs(c)*source.height));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#5e5e5e';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.translate(canvas.width/2,canvas.height/2);
    ctx.rotate(angle);
    ctx.scale(mirror?-scale:scale,scale);
    ctx.translate(-source.width/2,-source.height/2);
    const inverse = ctx.getTransform().inverse();
    ctx.drawImage(source,0,0);
    return {canvas,scale,project(point) {
      const {x,y} = inverse.transformPoint(point);
      return {x,y};
    }};
  }

  // The two mesh views can agree even when heavy pigment or an obstruction
  // pulls them off the features. Use clear local landmarks on a turned fit.
  function alignTurnedPortrait(source, face) {
    const a = face.anchors;
    const span = eyeSpan(face);
    const roll = Math.atan2(a.rightEye.y-a.leftEye.y,a.rightEye.x-a.leftEye.x);
    if (span<60) return face;
    const view = crop(source,face,3.2,roll,320); // 100 pixels between the eyes.
    const local = p=>view.unproject(p.x,p.y);
    const tip = local(a.nose), mouth = local(a.mouth);
    const turn = tip.x - midpoint(local(a.leftEye),local(a.rightEye)).x;
    if (Math.abs(turn)<28) return face;
    const side = Math.sign(turn);
    const pixels = view.canvas.getContext('2d').getImageData(0,0,320,320).data;
    const sample = (x,y) => {
      const px=Math.round(x), py=Math.round(y);
      const i = 4*(py*320+px);
      if (px<0 || px>=320 || py<0 || py>=320 || pixels[i+3]<200) return {};
      const r=pixels[i], g=pixels[i+1], b=pixels[i+2];
      return {light:.22*r+.72*g+.06*b, red:r-.5*(g+b)};
    };

    // Look for the near nostril with a continuous light ridge above it.
    // One dark fleck in the face paint shouldn't move the nose.
    const nostril=[];
    for (let u=8;u<=48;u++) {
      const x=tip.x-side*u;
      let best=100, row;
      for (let y=tip.y-28;y<=tip.y+6;y++) {
        const shadow=sample(x,y).light;
        const ridge=sample(x,y-16).light;
        const contrast=ridge-shadow;
        if (contrast>best && shadow<70 && sample(x,y+10).light>shadow+16) {
          best=contrast;
          row=y;
        }
      }
      if (row!==undefined) nostril.push({x,y:row});
    }
    const anchors={...a};
    if (nostril.length>=11) {
      const rim=nostril[Math.floor(nostril.length/2)];
      const nose={x:rim.x+side*21,y:rim.y-11};
      if (sample(nose.x,nose.y).light>130 && distance(nose,tip)<42) anchors.nose=view.project(nose);
    }

    // Find the dark crease between two pigmented bands. Follow the visible
    // section until the crease ends, even if the rest is behind an object.
    const seam=[];
    for (let u=-67;u<=30;u++) {
      const x=mouth.x+side*u;
      let best=12, row;
      for (let y=mouth.y-21;y<=mouth.y+16;y++) {
        const above=sample(x,y-8), below=sample(x,y+8);
        if (!(above.red>16 && below.red>16)) continue;
        const line=sample(x,y).light;
        if (line>32 || sample(x-5*side,y-1).light>45 || sample(x+5*side,y+1).light>45) continue;
        const contrast=Math.min(above.light,below.light)-line;
        if (contrast>best) { best=contrast; row=y; }
      }
      if (row!==undefined) seam.push({x,y:row});
    }
    let mouthOccluder;
    if (seam.length>=18) {
      const center=seam[Math.floor(seam.length*.63)];
      if (distance(center,mouth)<48) {
        anchors.mouth=view.project(center);
        mouthOccluder=brightLipObstruction(center,side,sample,view.project);
      }
    }
    if (anchors.nose===a.nose && anchors.mouth===a.mouth) return face;
    // Keep the eye sockets and jaw in place. The lip and nose measurements
    // are local corrections, so warping the entire head can pinch its outline.
    const mesh=face.mesh.slice();
    if (anchors.mouth!==a.mouth) {
      // When an object has pulled the seam toward one corner, preserve
      // the measured lip width while recentering the two arcs on the crease.
      const corners=[mesh[61],mesh[291]].map(local).sort((p,q)=>p.x-q.x);
      const width=corners[1].x-corners[0].x;
      const center=local(anchors.mouth);
      for (const index of window.ClownPaint.lipIndices) {
        const p=local(face.mesh[index]);
        const end=corners[Number(p.x>mouth.x)];
        const fraction=(end.x-mouth.x)*side<0 ? .56 : .44;
        const stretch=width*fraction/Math.max(1,Math.abs(end.x-mouth.x));
        const x=center.x+(p.x-mouth.x)*Math.max(.65,Math.min(2.1,stretch));
        const y=center.y+(p.y-mouth.y)+.13*side*(x-center.x-p.x+mouth.x);
        mesh[index]={...view.project({x,y}),z:face.mesh[index].z};
      }
    }
    const noseAligned=anchors.nose!==a.nose;
    if (noseAligned) {
      for (const i of window.ClownPaint.noseTipIndices) {
        const p=face.mesh[i];
        mesh[i]={x:p.x+anchors.nose.x-a.nose.x,y:p.y+anchors.nose.y-a.nose.y,z:p.z};
      }
    }
    return {...face,anchors,mesh,mouthOccluder,noseAligned};
  }

  // Trace a narrow bright object entering the lip seam, such as a straw.
  // Require it to extend out of the mouth so teeth stay inside the aperture.
  function brightLipObstruction(center, side, sample, project) {
    const top=[], bottom=[];
    let row=center.y;
    for (let u=0;u<=78;u++) {
      const x=center.x+side*u;
      let start, end;
      for (let y=Math.round(row)-9;y<=row+11;y++) {
        const p=sample(x,y);
        if (p.light>115 && Math.abs(p.red)<22) {
          start ??= y;
          end=y;
        }
      }
      if (start===undefined) {
        if (top.length || u>25) break;
        continue;
      }
      row=(start+end)/2;
      top.push(project({x:x-side,y:start-2}));
      bottom.push(project({x:x-side,y:end+2}));
    }
    return top.length>=28 && row>center.y+16 ? top.concat(bottom.reverse()) : null;
  }

  // A turned fit can project past a bright background. Locate the actual
  // contour in a face-aligned crop before carrying the mesh to the new tips.
  function alignProfile(source,face,eyes) {
    const span = face.profileSpan;
    const a = face.anchors, near=face.leftEyeOpacity?'leftEye':'rightEye';
    const side = near==='leftEye'?1:-1;
    const firstLid = face.swapped ? near==='rightEye' : near==='leftEye';
    const [outer,inner] = (firstLid ? [33,133] : [263,362]).map(i=>face.mesh[i]);
    const width = distance(outer,inner);
    if (width<span*.10) return face;
    const c=(inner.x-outer.x)/width, s=(inner.y-outer.y)/width;
    const at = (u,v)=>({x:a.nose.x+span*(c*u-side*s*v), y:a.nose.y+span*(s*u+side*c*v)});
    // Normalize to 128 pixels per interocular span. The predicted nose is
    // at (96,64), with the cheek on the left for either facing direction.
    const origin=at(-.75,-.5);
    const canvas=document.createElement('canvas');
    canvas.width=128;
    canvas.height=160;
    const ctx=canvas.getContext('2d');
    const scale=128/span;
    ctx.setTransform(scale*c,-side*scale*s,scale*s,side*scale*c,
      -scale*(origin.x*c+origin.y*s),side*scale*(origin.x*s-origin.y*c));
    ctx.drawImage(source,0,0);
    const pixels=ctx.getImageData(0,0,128,160).data;
    const light=(x,y)=>{
      const i=(y*128+x)*4;
      return .21*pixels[i]+.72*pixels[i+1]+.07*pixels[i+2];
    };
    const edge = y=>{
      if (y<0 || y>=canvas.height) return null;
      const inside=light(52,y), outside=light(122,y);
      if (outside-inside<90) return null;
      const threshold=(inside+outside)/2;
      for (let x=55;x<120;x++) if (light(x,y)>threshold && light(x+2,y)>threshold) return x;
      return null;
    };
    let tip = 0, row=0;
    for (let y=29;y<=87;y++) {
      const x=edge(y);
      if (x>tip) {tip=x;row=y;}
    }
    if (tip<80 || row<34 || row>80) return face;
    const ridge=edge(row-14), base=edge(row+14);
    if (!ridge || !base || ridge>=tip-3 || base>=tip-3) return face;
    const anchors={...a};
    anchors.nose=at((tip-96-10)/128,(row-64+2)/128);
    const eye=midpoint(...eyes);
    if (distance(eye,a[near])<.45*span) {
      const shift={x:.65*(eye.x-a[near].x),y:.65*(eye.y-a[near].y)};
      for (const key of ['leftEye','rightEye']) anchors[key]={x:a[key].x+shift.x,y:a[key].y+shift.y};
    }
    const du = a.mouth.x-a.nose.x,dv = a.mouth.y-a.nose.y;
    const lipRow = Math.round(64+side*scale*(c*dv-s*du));
    if (lipRow>85 && lipRow<148) {
      const rim=edge(lipRow);
      const advance = rim-96-2-scale*(c*du+s*dv);
      if (rim && Math.abs(advance)<15) anchors.mouth=at((rim-96-2)/128,(lipRow-64)/128);
    }
    const mesh=window.ClownMesh.warp(face,anchors);
    if (!mesh || mesh===face.mesh) return face;
    // Keep the visible lip against the mouth seam where the head turns away.
    for (const index of window.ClownPaint.lipIndices) {
      const p=mesh[index];
      const u=scale*((p.x-a.nose.x)*c+(p.y-a.nose.y)*s);
      const v=scale*side*((p.y-a.nose.y)*c-(p.x-a.nose.x)*s);
      const tightened=.77*v+.23*(lipRow-64);
      const x=edge(Math.round(tightened+64));
      if (x && Math.abs(x-96-u)<55) Object.assign(p,at(Math.min(x-98,u)/128,tightened/128));
    }
    return {...face,anchors,mesh};
  }

  async function reframedFaces(source, proposals, detector, signal) {
    const short = Math.min(source.width,source.height);
    const guides = proposals.filter(hit=>hit.confidence>=.93 && hit.area>=.025*short*short);
    if (!guides.length || short<300) return [];
    const measure = async view => (await window.ClownMesh.detect(view.canvas,'FRAME',undefined,signal)).map(face=>{
      const anchors = Object.fromEntries(Object.entries(face.anchors).map(([key,p])=>[key,view.project(p)]));
      const reversed = anchors.leftEye.x>anchors.rightEye.x;
      if (reversed) [anchors.leftEye,anchors.rightEye] = [anchors.rightEye,anchors.leftEye];
      return window.ClownPhoto.profileFromMesh({...face,anchors,swapped:reversed!==face.swapped,
        mesh:face.mesh.map(point=>({...view.project(point),z:point.z/view.scale})),pose:null},source.width,source.height);
    });

    // Smaller inputs can separate a face from nearby paint, text, or shadow.
    // A frontal fit must repeat across views and agree on the lower features.
    const front = (await measure(photoView(source))).filter(face=>{
      const span = eyeSpan(face);
      const a = face.anchors;
      return !face.profile && span>=.13*short && guides.some(({anchors:b})=>
        distance(a.nose,b.nose)<.50*span && distance(a.mouth,b.mouth)<.47*span &&
        distance(midpoint(a.leftEye,a.rightEye),midpoint(b.leftEye,b.rightEye))<.8*span);
    });
    const tiltedGuides = guides.filter(({anchors:a,confidence})=>confidence>=.97 &&
      distance(a.leftEye,a.rightEye)<.55*distance(midpoint(a.leftEye,a.rightEye),a.mouth));
    if (!front.length && !tiltedGuides.length) return [];

    // A near-profile can have merged detector eyes. A compact mirrored
    // measurement still has to agree with the dense fit's visible features.
    let mirror, support;
    for (const angle of [-25,25]) {
      const turned = await measure(photoView(source,angle*Math.PI/180));
      const stable = front.filter(face=>turned.some(other=>Object.keys(face.anchors).every(key=>
        distance(face.anchors[key],other.anchors[key])<.20*eyeSpan(face))));
      if (stable.length) return stable.map(face=>alignTurnedPortrait(source,face));
      for (const face of turned) {
        if (!measuredProfile(face,source) || !tiltedGuides.some(hit=>agrees(face.anchors,hit.anchors,.70*face.profileSpan))) continue;
        mirror ??= photoView(source,0,true);
        support ??= await detector.detect(mirror.canvas,signal);
        const hit = support.find(hit=>supportsYuNet(face,[hit],mirror.project));
        if (!hit) continue;
        const near = face.leftEyeOpacity ? 'leftEye' : 'rightEye';
        const eyes = hit.eyes.map(mirror.project);
        const eye = Number(eyes.some(point=>distance(face.anchors[near],point)<.40*face.profileSpan));
        const nose = Number(distance(face.anchors.nose,mirror.project(hit.nose))<.34*face.profileSpan);
        const mouth = Number(distance(face.anchors.mouth,mirror.project(midpoint(...hit.mouthCorners)))<.34*face.profileSpan);
        if (eye || nose || mouth) return [{...alignProfile(source,face,eyes),[near+'Opacity']:eye,noseOpacity:nose,mouthOpacity:mouth}];
      }
    }
    return [];
  }

  // Repeated texture can trigger several weak crops. A single reflected
  // mesh should not validate its neighbors unless it survives a change of
  // scale as well. Whole-photo detections and independent votes bypass this.
  async function stableCenter(source, face, signal, scale=1) {
    const mesh = window.ClownMesh;
    if (!mesh?.detectInBox) return true;
    const span = eyeSpan(face), {nose} = face.anchors;
    const width=2.2*span*scale, height=2.65*span*scale;
    const box = {x:nose.x-width/2,y:nose.y-.075*span-height/2,width,height};
    for (const mirrored of [false,true]) {
      const views = await mesh.detectInBox(source,box,signal,mirrored);
      if (views.some(other => Object.keys(face.anchors).every(key =>
        distance(other.anchors[key],face.anchors[key]) < .32*span))) return true;
    }
    return false;
  }

  async function confirmsCrop(source, face, detector, signal, proposals, group) {
    const {canvas,project,unproject} = crop(source,face,5.4);
    const hits = await detector.detect(canvas,signal);
    if (supportsYuNet(face,hits,project)) return true;
    if (!face.mesh) return false;

    // The measured dark lenses explain the lack of visible pupils. Only
    // take this shortcut for a mesh measured in the whole photograph.
    if (face.fromFullFrame && window.ClownLensMask) {
      const pixels = canvas.getContext('2d').getImageData(0,0,160,160).data;
      const read = (x,y) => {
        const p = unproject(x,y), px = Math.floor(p.x), py = Math.floor(p.y);
        if (px<0 || px>=160 || py<0 || py>=160) return null;
        const i = (py*160+px)*4;
        return pixels[i+3]>127 ? pixels.subarray(i,i+3) : null;
      };
      if (window.ClownLensMask.detect(face.anchors,read).length===2) return true;
    }

    // A real face should stay put when the crop is reflected. A shifted fit
    // on text or on the opposite side of an object is weak evidence.
    const ctx = canvas.getContext('2d');
    ctx.setTransform(-1,0,0,1,canvas.width,0);
    ctx.drawImage(canvas,0,0);
    const radius = eyeSpan(face)*.30;
    const reflected = await window.ClownMesh.detect(canvas,'FRAME',undefined,signal);
    const matchesReflection = reflected.some(other=>{
      const mapped = Object.fromEntries(Object.entries(other.anchors).map(([name,p])=>[name,project({x:canvas.width-p.x,y:p.y})]));
      [mapped.leftEye,mapped.rightEye] = [mapped.rightEye,mapped.leftEye];
      return agrees(face.anchors,mapped,radius);
    });
    if (matchesReflection) {
      if (face.fromFullFrame || supports(face,proposals)) return true;
      // Keep an isolated reflection on hard-to-see subjects. Blown highlights,
      // like repeated textures in groups, can mimic facial landmarks.
      const clipped = () => {
        const data=ctx.getImageData(56,56,48,48).data;
        let highlights=0;
        for (let i=0;i<data.length;i+=4) {
          if (data[i]>246 && data[i+1]>246 && data[i+2]>246) highlights++;
        }
        return highlights>48*48*.08;
      };
      if ((!group && !clipped()) || await stableCenter(source,face,signal)) return true;
    }
    const {leftEye,rightEye} = face.anchors;
    const roll = Math.atan2(rightEye.y-leftEye.y,rightEye.x-leftEye.x);
    // The detector's landmarks are more reliable when the two eyes are level.
    if (Math.abs(roll)>.40 && eyeSpan(face)>=30) {
      const straight = crop(source,face,4.4,roll);
      if (supportsYuNet(face,await detector.detect(straight.canvas,signal),straight.project)) return true;
    }
    // Helmets and reflective eyewear may conceal enough features that a
    // reflected mesh fails, even though the models agree in the original view.
    if (supports(face,proposals.filter(other=>other.confidence>=.95))) {
      const close = crop(source,face,4);
      const meshes = await window.ClownMesh.detect(close.canvas,'FRAME',undefined,signal);
      if (meshes.some(other=>agrees(face.anchors,Object.fromEntries(Object.entries(other.anchors)
        .map(([name,point])=>[name,close.project(point)])),eyeSpan(face)*.18))) return 'local';
    }
    // A tight crop can hide one eye or some of the face contour. Give a
    // small mesh another chance with independent evidence from a wider crop.
    if (face.fromFullFrame || eyeSpan(face)>.075*Math.min(source.width,source.height)) return false;
    const wider = crop(source,face,6);
    return supportsYuNet(face,await detector.detect(wider.canvas,signal),wider.project);
  }

  function matchingSparse(face, proposals, project, fraction, confidence) {
    const tolerance = eyeSpan(face)*fraction;
    return proposals.filter(other=>other.confidence>=confidence && Object.entries(face.anchors)
      .every(([name,point])=>distance(point,project(other.anchors[name]))<tolerance));
  }

  function reflectiveEyes(pixels, unproject, {leftEye,rightEye}) {
    const dx=rightEye.x-leftEye.x, dy=rightEye.y-leftEye.y;
    const median=values=>values.sort((a,b)=>a-b)[Math.floor(values.length/2)];
    function sample(eye, rows) {
      const light=[], tint=[];
      for (const v of rows) for (const u of [-.20,-.10,0,.10,.20]) {
        const p=unproject(eye.x+dx*u-dy*v,eye.y+dy*u+dx*v);
        const x=Math.floor(p.x), y=Math.floor(p.y);
        if (x<0 || x>=160 || y<0 || y>=160) continue;
        const i=(y*160+x)*4;
        if (pixels[i+3]<128) continue;
        const [r,g,b]=pixels.subarray(i,i+3);
        light.push(.21*r+.72*g+.07*b);
        tint.push(Math.max(g,b)-r);
      }
      return light.length>=rows.length*4 ? {light:median(light),tint:median(tint)} : null;
    }
    const bands=[leftEye,rightEye].map(eye=>({
      lens:sample(eye,[-.16,-.08,0,.08,.16]), above:sample(eye,[-.51,-.45,-.36]), cheek:sample(eye,[.42,.50,.58])
    }));
    if (!bands.every(({lens,above,cheek})=>lens && above && cheek && lens.light+18<Math.max(above.light,cheek.light))) return null;
    const visible=bands.map(({lens,cheek})=>Number(lens.tint>=10 && lens.tint-cheek.tint>=20));
    return visible.some(Boolean) ? visible : null;
  }

  async function confirmsReflectiveEyewear(source, face, proposals, signal) {
    const detector=window.ClownLandmarks;
    if (!detector?.detectMany || face.mesh || face.profile || eyeSpan(face)<14) return null;
    if (matchingSparse(face,proposals,point=>point,.34,.94).length<2) return null;
    const {canvas,project,unproject}=crop(source,face,5.4);
    const ctx=canvas.getContext('2d');
    const image=ctx.getImageData(0,0,canvas.width,canvas.height);
    const eyes=reflectiveEyes(image.data,unproject,face.anchors);
    if (!eyes) return null;
    const original=await detector.detectMany(canvas,{search:false,signal});
    if (!matchingSparse(face,original,project,.22,.99).length) return null;
    const levels=Uint8ClampedArray.from({length:256},(_,value)=>255*(value/255)**.58);
    for (let i=0;i<image.data.length;i+=4) {
      for (let channel=0;channel<3;channel++) image.data[i+channel]=levels[image.data[i+channel]];
    }
    ctx.putImageData(image,0,0);
    const lifted=await detector.detectMany(canvas,{search:false,signal});
    return matchingSparse(face,lifted,project,.20,.99).length ? eyes : null;
  }

  async function filter(source, faces, {proposals = [], loadYuNet, signal} = {}) {
    if (!faces.length || !loadYuNet) return faces;
    signal?.throwIfAborted();
    // In crowded scenes an established group is not independent evidence
    // for another face on a hand, shirt or spectator seat. Recheck extra
    // tile meshes in a centered view before extending the first batch.
    const batch=window.ClownMesh?.initialStillBatch;
    if (faces.length>batch) {
      const kept=faces.slice(0,batch);
      for(const face of faces.slice(batch)) {
        signal?.throwIfAborted();
        if (face.fromGroupRecovery || !face.mesh || await stableCenter(source,face,signal) ||
            await stableCenter(source,face,signal,1.6)) kept.push(face);
      }
      faces=kept;
    }
    const trusted = new Set(faces.filter(face=>hasInk(face) || face.fromGroupRecovery || hasStrongSparseSupport(face,proposals) ||
      face.mesh && face.fromFullFrame && (face.profile || supports(face,proposals))));
    const local = new Set(faces.filter(face=>!face.fromFullFrame && measuredProfile(face,source)));
    // Cropped evidence supports its own features without confirming context elsewhere in the photo.
    for (const face of local) trusted.add(face);
    if (trusted.size===faces.length) return faces;

    const controller = new AbortController();
    const stop = () => controller.abort();
    signal?.addEventListener('abort',stop,{once:true});
    const deadline = setTimeout(stop,2100);
    const active = controller.signal;
    let baseline;
    try {
      const stopped = new Promise(resolve=>active.addEventListener('abort',()=>resolve(null),{once:true}));
      const detector = await Promise.race([loadYuNet(),stopped]);
      active.throwIfAborted();
      if (!detector) return faces;
      const hits = await detector.detect(source,active);
      for (const face of faces) if (supportsYuNet(face,hits)) trusted.add(face);
      // A photograph with a supported wearer can contain distant or partially
      // visible neighbors. Preserve established dense fits while checking
      // sparse proposals and isolated crop detections more strictly.
      const hasOriginalSeed = () => faces.some(face=>!face.fromGroupRecovery && !local.has(face) && trusted.has(face));
      for (const face of faces) {
        if (trusted.has(face)) continue;
        const group = faces.length>1 && hasOriginalSeed();
        const confirmed = (group && face.mesh) || await confirmsCrop(source,face,detector,active,proposals,faces.length>1);
        if (confirmed) trusted.add(face);
        if (confirmed==='local') local.add(face);
      }
      if (faces.length>1 && hasOriginalSeed()) for (const face of faces) if (face.mesh) trusted.add(face);
      baseline = faces.filter(face=>trusted.has(face));
      if (baseline.length) return baseline;
      for (const face of faces) {
        if (await confirmsNormalizedCrop(source,face,proposals,active)) return [visibleTiltedFit(face)];
        const eyes=await confirmsReflectiveEyewear(source,face,proposals,active);
        if (eyes) {
          // The lenses establish the eye region. Leave uncertain lower features clear.
          return [{...face,leftEyeOpacity:eyes[0],rightEyeOpacity:eyes[1],noseOpacity:0,mouthOpacity:0}];
        }
      }
      const reframed = await reframedFaces(source,proposals,detector,active);
      if (reframed.length || !window.ClownEdgeProfile) return reframed;
      return window.ClownEdgeProfile.recover(source,faces,active);
    } catch {
      signal?.throwIfAborted();
      return baseline || faces;
    } finally {
      clearTimeout(deadline);
      signal?.removeEventListener('abort',stop);
      stop();
    }
  }

  window.ClownStillEvidence = { filter };
})();
