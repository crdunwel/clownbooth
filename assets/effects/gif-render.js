(() => {
  'use strict';

  const features = ['leftEye', 'rightEye', 'nose', 'mouth'];
  const trackingCache = new WeakMap();
  const poseCache = new WeakMap();
  const placementCache = new WeakMap();
  const span = ({leftEye, rightEye}) => Math.hypot(rightEye.x - leftEye.x, rightEye.y - leftEye.y);

  function surface(width, height, read = false) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas.getContext('2d', {willReadFrequently:read});
  }

  // Carry each manual correction along the moving eye line, then apply the
  // editor's additional rotation about the tracked nose.
  function fitPoints(original, edited, tracked, rotation) {
    if (original === tracked && !rotation) return edited;
    const x = original.rightEye.x - original.leftEye.x, y = original.rightEye.y - original.leftEye.y;
    const u = tracked.rightEye.x - tracked.leftEye.x, v = tracked.rightEye.y - tracked.leftEye.y;
    const denominator = Math.max(0.000001, x*x + y*y);
    const a = original === tracked ? 1 : (u*x + v*y) / denominator;
    const b = original === tracked ? 0 : (v*x - u*y) / denominator;
    const points = {};
    for (const name of features) {
      const dx = edited[name].x - original[name].x, dy = edited[name].y - original[name].y;
      points[name] = {x:tracked[name].x + a*dx - b*dy, y:tracked[name].y + b*dx + a*dy};
    }
    if (rotation) {
      const angle = rotation * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
      for (const name of features) {
        const dx = points[name].x - points.nose.x, dy = points[name].y - points.nose.y;
        points[name] = {x:points.nose.x + dx*cos - dy*sin, y:points.nose.y + dx*sin + dy*cos};
      }
    }
    return points;
  }

  // Compare four small patches on consecutive composited frames. This also
  // follows a hand-placed face on drawings that the landmark model can't see.
  function patchMotion(before, after, width, height, point, distance, expected = point) {
    const x = Math.round(point.x), y = Math.round(point.y), edge = 4;
    if (x < edge || y < edge || x >= width-edge || y >= height-edge) return null;
    const offsets = [];
    let lo = 255, hi = 0;
    for (let j=-edge; j<=edge; j+=2) for (let i=-edge; i<=edge; i+=2) {
      const k = (y+j)*width + x+i;
      offsets.push(k);
      lo = Math.min(lo, before[k]);
      hi = Math.max(hi, before[k]);
    }
    if (hi-lo < 16) return null;
    const ox = Math.round(expected.x)-x, oy = Math.round(expected.y)-y;
    let best = Infinity, mx = 0, my = 0;
    function consider(dx, dy) {
      if (x+dx < edge || x+dx >= width-edge || y+dy < edge || y+dy >= height-edge) return;
      const shift = dy*width + dx;
      let sum = 0;
      for (const k of offsets) {
        sum += Math.abs(before[k] - after[k+shift]);
        if (sum >= best*offsets.length) return;
      }
      const score = sum/offsets.length + ((dx-ox)**2 + (dy-oy)**2)*0.012;
      if (score < best) { best=score; mx=dx; my=dy; }
    }
    consider(ox,oy);
    if (best > 0) {
      for (let dy=-distance; dy<=distance; dy++) for (let dx=-distance; dx<=distance; dx++) consider(ox+dx,oy+dy);
    }
    if (best > 24) return null;
    const shift = my*width + mx;
    let min = 255, max = 0;
    for (const k of offsets) {
      min = Math.min(min, after[k+shift]);
      max = Math.max(max, after[k+shift]);
    }
    return max-min >= (hi-lo)*.4 ? {x:mx,y:my,error:best,contrast:hi-lo} : null;
  }

  function predict(anchors, before, after, width, height, sx, sy, previous) {
    const radius = Math.min(18, Math.max(6, Math.round(span(anchors)*sx*.6)));
    const supported = previous.profile ? features.filter(k => previous[k+'Opacity'] > 0) : features;
    const offsets = supported.map(k => patchMotion(before, after, width, height,
      {x:anchors[k].x*sx, y:anchors[k].y*sy}, radius)).filter(Boolean);
    if (offsets.length < 2) return {anchors, matched:false};
    // Two independently matched regions must agree before moving the paint.
    const neighbors = offsets.map(a => offsets.filter(b => Math.hypot(a.x-b.x, a.y-b.y) <= 3));
    const group = neighbors.sort((a,b) => b.length-a.length)[0];
    if (group.length < 2) return {anchors, matched:false};
    const dx=group.reduce((sum,d) => sum+d.x,0)/group.length/sx;
    const dy=group.reduce((sum,d) => sum+d.y,0)/group.length/sy;
    return {anchors:Object.fromEntries(features.map(k => [k,{x:anchors[k].x+dx,y:anchors[k].y+dy}])), matched:true, support:group.length};
  }

  function nearEdge(anchors, width, height) {
    const margin = span(anchors) * 0.75;
    return features.some(name => {
      const p = anchors[name];
      return Math.min(p.x, p.y, width-p.x, height-p.y) < margin;
    });
  }

  // Match eye corners, brow, and upper cheek against a previously established
  // face. The current frame must still contain several pieces of the same eye
  // region. Successive guesses never become the appearance template.
  function followPartial(reference, last, gray, w, h, sx, sy) {
    const dx = reference.anchors.rightEye.x-reference.anchors.leftEye.x;
    const dy = reference.anchors.rightEye.y-reference.anchors.leftEye.y;
    const nose = reference.anchors.nose, left = reference.anchors.leftEye;
    const down = Math.sign(dx*(nose.y-left.y)-dy*(nose.x-left.x)) || 1;
    const radius = Math.min(18, Math.max(5, Math.round(span(last)*sx*.55)));
    let best = null;
    for (const [eye, side] of [['leftEye',-1],['rightEye',1]]) {
      if (reference[eye+'Opacity'] === 0) continue;
      const origin = reference.anchors[eye], predicted = last[eye];
      const ex = predicted.x*sx, ey = predicted.y*sy;
      if (ex < -radius || ex > w+radius || ey < -radius || ey > h+radius) continue;
      const matches = [];
      for (const [along, below] of [[0,0],[-.23,0],[.25,0],[0,-.32],[-.23,-.45],
        [.32,-.42],[.48,-.12],[-.25,.27],[.23,.32],[0,.48]]) {
        const rx = (along*side*dx-below*down*dy)*sx, ry = (along*side*dy+below*down*dx)*sy;
        const start = {x:origin.x*sx+rx, y:origin.y*sy+ry};
        // Overlapping samples on very small faces are not independent evidence.
        if (matches.some(m => Math.hypot(start.x-m.start.x, start.y-m.start.y) < 3.5)) continue;
        const end = {x:ex+rx, y:ey+ry};
        const patch = patchMotion(reference.gray, gray, w, h, start, radius, end);
        if (!patch || patch.error > Math.min(17, 4+patch.contrast*.17)) continue;
        matches.push({x:patch.x-(predicted.x-origin.x)*sx,
          y:patch.y-(predicted.y-origin.y)*sy, start, inner:Math.hypot(along,below)<.35});
      }
      for (const pivot of matches) {
        const group = matches.filter(m => Math.hypot(m.x-pivot.x,m.y-pivot.y) <= 2.5);
        if (group.length < 3 || !group.some(m => m.inner) || (best && group.length <= best.count)) continue;
        const x = group.reduce((n,m) => n+m.x,0)/group.length, y = group.reduce((n,m) => n+m.y,0)/group.length;
        if (ex+x < -(reference.leftMargin || 0) || ex+x >= w+(reference.rightMargin || 0) ||
            ey+y < 0 || ey+y >= h) continue;
        best = {x,y,count:group.length};
      }
    }
    if (!best) return null;
    return Object.fromEntries(features.map(k => [k,{x:last[k].x+best.x/sx, y:last[k].y+best.y/sy}]));
  }

  function exitEyeTemplate(reference, eye, i, right, w, h, sx, sy) {
    const origin=reference.anchors[eye], d=span(reference.anchors)*sx;
    let cx=origin.x, cy=origin.y, reach=d*.33;
    const mesh=reference.shape?.data, pupil=reference.inkEyes?.[i];
    if (mesh) {
      const corners=(reference.shape.swapped ? 1-i : i) ? [263,362] : [33,133];
      reach=Math.max(...corners.map(id=>(mesh[id*3]-cx)*sx*(right ? -1 : 1)));
    } else if (pupil) {
      reach=Math.min(d*.4,pupil.rx*d*1.7);
    } else if (!reference.manual) {
      // A sparse detector can place the point on the whites of a cartoon eye.
      // Only refine it using the original, still visible dark pupil.
      const measured=window.ClownDrawing?.findPupil?.({width:w,height:h,scale:sx,gray:reference.gray},origin,d/sx);
      if (measured && Math.hypot(measured.x-cx,measured.y-cy)<.28*d/sx) {
        cx+=(measured.x-cx)*.72;
        cy+=(measured.y-cy)*.72;
      }
    }
    const x=Math.round(cx*sx), y=Math.round(cy*sy);
    // Mesh corners end at the lid opening. Lashes can extend past them,
    // especially on drawings. Follow a continuous dark line only while there
    // are lighter pixels both above and below it; a hairline alone cannot vote.
    if (mesh) {
      const band=Math.max(2,Math.round(d*.13)), flank=Math.max(2,Math.round(d*.16));
      const limit=Math.min(d*.46,reach+d*.25);
      for (let u=Math.max(1,Math.floor(reach));u<=limit;u++) {
        const col=x+(right ? -u : u);
        if (col<0 || col>=w || y-band-flank<0 || y+band+flank>=h) break;
        let contrast=0;
        for (let row=y-band;row<=y+band;row++) {
          const k=row*w+col;
          let above=0, below=0;
          for (let v=1;v<=flank;v++) {
            above=Math.max(above,reference.gray[k-v*w]);
            below=Math.max(below,reference.gray[k+v*w]);
          }
          contrast=Math.max(contrast,Math.min(above,below)-reference.gray[k]);
        }
        if (contrast<32) break;
        reach=Math.max(reach,u+.5);
      }
    }
    const rx=Math.max(5,Math.round(d*.68)), ry=Math.max(5,Math.round(d*.46));
    const stride=Math.max(1,Math.floor(d/22)), samples=[], lid=[];
    for (let v=-ry;v<=ry;v+=stride) for (let u=-rx;u<=rx;u+=stride) {
      const px=x+u, py=y+v;
      if (px<0 || px>=w || py<1 || py>=h-1) continue;
      const k=py*w+px, gradient=reference.gray[k+w]-reference.gray[k-w];
      const sample={u,v,color:reference.gray[k],gradient};
      samples.push(sample);
      if (Math.abs(u)<=reach && Math.abs(v)<=d*.20 && Math.abs(gradient)>=18) lid.push(sample);
    }
    return {cx,cy,x,y,reach,samples,lid};
  }

  // Only the visible part of a measured eye can vote on the match. Test the
  // signed edges on the eyelid first, then the wider patch to reject a similar
  // line on hair or clothing. Never turn an inferred frame into the template.
  function clippedEyeError(template, gray, w, h, x, y) {
    let lidError=0, contrast=0, agree=0, count=0;
    for (const p of template.lid) {
      const px=x+p.u, py=y+p.v;
      if (px<0 || px>=w || py<1 || py>=h-1) continue;
      const k=py*w+px, gradient=gray[k+w]-gray[k-w];
      lidError+=Math.abs(gray[k]-p.color)+.60*Math.abs(gradient-p.gradient);
      contrast+=Math.abs(p.gradient);
      if (gradient*Math.sign(p.gradient)>.35*Math.abs(p.gradient)) agree++;
      count++;
    }
    // High-contrast lashes can change intensity during a fractional-pixel pan.
    if (count<3 || agree<.60*count || lidError/count>Math.min(44,8+.60*contrast/count)) return Infinity;
    const lidMean=lidError/count;
    let total=0;
    count=0;
    for (const p of template.samples) {
      const px=x+p.u, py=y+p.v;
      if (px<0 || px>=w || py<1 || py>=h-1) continue;
      const k=py*w+px, gradient=gray[k+w]-gray[k-w];
      total+=Math.abs(gray[k]-p.color)+.35*Math.abs(gradient-p.gradient);
      count++;
    }
    return count>=14 && total/count<=20 ? total/count+.55*lidMean : Infinity;
  }

  function followExitingEye(ref, old, gray, w, h, sx, sy) {
    const a=ref.anchors, d=span(a)*sx;
    if (d<10 || (!old?.visible && !old?.croppedEye)) return null;
    const right=a.nose.x*sx>w/2, margin=x=>right ? w-1-x*sx : x*sx;
    const eye=margin(a.leftEye.x)>margin(a.rightEye.x) ? 'leftEye' : 'rightEye';
    if (!ref[eye+'Opacity'] || margin(old.anchors[eye].x)>1.15*d) return null;
    const i=eye==='leftEye' ? 0 : 1, origin=a[eye];
    const template=ref.exitTemplate ??= exitEyeTemplate(ref,eye,i,right,w,h,sx,sy);
    const {cx,cy,x,y,reach}=template;
    const last=old.anchors[eye];
    const px=Math.round((last.x+(old.croppedEye ? 0 : cx-origin.x))*sx);
    const py=Math.round((last.y+(old.croppedEye ? 0 : cy-origin.y))*sy);
    const radius=Math.min(19,Math.max(5,Math.round(d*.65)));
    let bestScore=Infinity, bestX, bestY;
    for (let ty=Math.max(1,py-radius);ty<=Math.min(h-2,py+radius);ty++) {
      for (let tx=px-radius;tx<=px+radius;tx++) {
        const distance=right ? w-1-tx : tx;
        if (distance < -reach+1 || distance>d*.62 || distance>margin(origin.x)-1) continue;
        const score=clippedEyeError(template,gray,w,h,tx,ty)+Math.hypot(tx-px,ty-py)*.15;
        if (score<bestScore) { bestX=tx; bestY=ty; bestScore=score; }
      }
    }
    if (!Number.isFinite(bestScore)) return null;
    const shiftX=(bestX-x)/sx, shiftY=(bestY-y)/sy;
    const anchors=Object.fromEntries(features.map(k=>[k,{x:a[k].x+shiftX,y:a[k].y+shiftY}]));
    // While other anatomy is still inside, keep the ordinary multi-feature fit.
    if (features.some(k=>k!==eye && ref[k+'Opacity']>0 && margin(anchors[k].x)>=0)) return null;
    anchors[eye]={x:cx+shiftX,y:cy+shiftY};
    return {anchors,sparse:true,visible:true,partial:true,croppedEye:true,matchedFrame:ref.index,
      profile:true,profileSpan:span(a),croppedEyeReach:reach/d,inkEyes:ref.inkEyes,leftEyeOpacity:+(i===0),
      rightEyeOpacity:+(i===1),noseOpacity:0,mouthOpacity:0};
  }

  function lipAxes(rings, previous, current) {
    if (!rings) return;
    const dx=current.rightEye.x-current.leftEye.x, dy=current.rightEye.y-current.leftEye.y;
    const ox=previous.rightEye.x-previous.leftEye.x, oy=previous.rightEye.y-previous.leftEye.y;
    const length2=dx*dx+dy*dy;
    if (length2<1) return;
    const scale=(dx*ox+dy*oy)/length2, roll=(dx*oy-dy*ox)/length2;
    return rings.map(ring=>ring.map(p=>({x:p.x*scale-p.y*roll, y:p.x*roll+p.y*scale})));
  }

  // A sparse entrant can see the mouth before the colored island can be
  // traced. Borrow its next measured outline only if independent pieces of
  // both lips still translate together in the current, already matched shot.
  function enteringLipOutline(reading,seed,fit,before,after,w,h,sx,sy) {
    const partialEntry=reading.entranceFrame!=null;
    if (!seed.inkLips || reading.inkLips || reading.data || !reading.visible ||
        (!partialEntry && (reading.profile || reading.mouthOpacity===0))) return reading;
    const guide=seed.anchors, mouth=guide.mouth, dx=guide.rightEye.x-guide.leftEye.x,
      dy=guide.rightEye.y-guide.leftEye.y;
    const radius=Math.max(2,Math.min(5,Math.ceil(span(guide)*sx*.12)));
    const votes=[];
    for (const u of [-.60,-.30,0,.30,.60]) for (const v of [-.17,.17]) {
      const x=(u*dx-v*dy)*sx,y=(u*dy+v*dx)*sy;
      const from={x:mouth.x*sx+x,y:mouth.y*sy+y};
      const to={x:fit.mouth.x*sx+x,y:fit.mouth.y*sy+y};
      const hit=patchMotion(before,after,w,h,from,radius,to);
      if (hit && hit.error<Math.min(13,3+hit.contrast*.13)) votes.push({...hit,u,v});
    }
    const groups=votes.map(p=>votes.filter(q=>Math.hypot(q.x-p.x,q.y-p.y)<=1.5));
    const group=groups.sort((a,b)=>b.length-a.length)[0];
    if (!group || group.length<4 || group.length<.7*votes.length ||
        !group.some(p=>p.v<0) || !group.some(p=>p.v>0) ||
        Math.max(...group.map(p=>p.u))-Math.min(...group.map(p=>p.u))<.5) return reading;
    // With only an eye track, require independent support on both sides of the
    // mouth too. A sliver of one corner cannot establish the whole outline.
    if (partialEntry && !(group.some(p=>p.u<=-.3) && group.some(p=>p.u>=.3))) return reading;
    const mean=k=>group.reduce((s,p)=>s+p[k],0)/group.length;
    const center={x:mouth.x+mean('x')/sx, y:mouth.y+mean('y')/sy};
    if (Math.hypot(center.x-reading.anchors.mouth.x,center.y-reading.anchors.mouth.y)>.6*span(guide)) return reading;
    const anchors={...reading.anchors,mouth:center};
    return {...reading,anchors,mouthOpacity:partialEntry ? 1 : reading.mouthOpacity,inkLips:lipAxes(seed.inkLips,guide,anchors)};
  }

  function refineEntryReading(reading, ref, fit, eye, image, w, h, sx, sy) {
    if (reading.data || reading.inkEyes || reading.profile) return reading;
    const anchors={...reading.anchors}, inkEyes=[null,null];
    for (const [key,k] of [['leftEye',0],['rightEye',1]]) {
      const matching=key===eye ? fit : followPartial({...ref,
        leftEyeOpacity:+(key==='leftEye'),rightEyeOpacity:+(key==='rightEye')},fit,image,w,h,sx,sy);
      if (!matching || Math.hypot(matching[key].x-fit[key].x,matching[key].y-fit[key].y)>.18*span(fit)) continue;
      anchors[key]=matching[key];
      inkEyes[k]=ref.inkEyes?.[k] || null;
    }
    return {...reading,anchors,inkEyes:inkEyes.some(Boolean) ? inkEyes : reading.inkEyes};
  }

  // Use the eye nearest the interior of the picture as a fixed appearance
  // template. Several distinct eyelid and brow patches must agree
  // on each earlier frame. The other three anchors only set scale and roll.
  const entranceWindow = 12;
  async function recoverEnteringEyes(source,cache,signal) {
    const {frames,images,width:w,height:h}=cache, sx=w/source.width, sy=h/source.height;
    const entrances=[];
    let sliceStart=Date.now();
    for (let i=1;i<frames.length;i++) {
      if (Date.now()-sliceStart>18 && typeof setTimeout==='function') {
        await new Promise(resolve=>setTimeout(resolve,0));
        sliceStart=Date.now();
      }
      signal.throwIfAborted();
      for (const [slot,first] of frames[i].entries()) {
        if (!first?.measured || frames[i-1][slot]?.visible || !nearEdge(first.anchors,source.width,source.height)) continue;
        const centerX=(first.anchors.leftEye.x+first.anchors.rightEye.x)/2;
        const right=source.width-centerX < centerX, sign=right ? 1 : -1;
        const margin=p=>right ? source.width-1-p.x : p.x;
        const eye=margin(first.anchors.leftEye)>margin(first.anchors.rightEye) ? 'leftEye' : 'rightEye';
        const eyeIndex=eye==='leftEye' ? 0 : 1;
        if (margin(first.anchors[eye])>2*span(first.anchors) || first[eye+'Opacity']===0) continue;
        // The earliest sparse reading at an edge may sit on the cheek. Prefer
        // a measured pupil from the next two observations of the same wearer.
        let seed=first, at=i;
        for (let j=i+1;j<=i+2 && j<frames.length;j++) {
          const next=frames[j][slot];
          if (!next?.visible || sceneChanged(images[j-1],images[j]) ||
              !overlapsFace(frames[j-1][slot],next)) break;
          if (next[eye+'Opacity'] && (next.inkEyes?.[eyeIndex] || next.data) &&
              !(seed.inkEyes?.[eyeIndex] || seed.data)) { seed=next; at=j; }
        }
        if (span(seed.anchors)*sx<9) continue;
        // A measured pupil can straddle the edge. Require the same real
        // patches even there, and allow at most its measured half-width.
        const rim=span(seed.anchors)*sx*Math.min(.16,seed.inkEyes?.[eyeIndex]?.rx || 0);
        const ref={anchors:seed.anchors,gray:images[at],inkEyes:seed.inkEyes,leftEyeOpacity:+(eye==='leftEye'),
          rightEyeOpacity:+(eye==='rightEye'),leftMargin:right ? 0 : rim,rightMargin:right ? rim : 0};
        let last=seed.anchors, elapsed=0;
        for (let j=at-1;j>=Math.max(0,i-entranceWindow);j--) {
          elapsed+=cache.delays[j] || 100;
          if (elapsed>850 || sceneChanged(images[j],images[j+1]) || (j<i && frames[j][slot]?.visible)) break;
          const fit=followPartial(ref,last,images[j],w,h,sx,sy);
          if (!fit || sign*(fit[eye].x-last[eye].x)<-2/sx) break;
          if (j>=i) {
            // A partial first detection may put the pupil on the cheek. Keep
            // its other measured parts and correct each eye only when pixels
            // verify the better landmark independently on this same frame.
            if (j!==source.fitFrameIndex) {
              const reading=refineEntryReading(frames[j][slot],ref,fit,eye,images[j],w,h,sx,sy);
              frames[j][slot]=enteringLipOutline(reading,seed,fit,images[at],images[j],w,h,sx,sy);
            }
          } else {
            if (sign*(fit[eye].x-seed.anchors[eye].x)<1 ||
                frames[j].some(other=>other?.visible && overlapsFace({anchors:fit},other))) break;
            // A source slot can first appear after several empty frames.
            // Keep the cached array dense for hit testing and correction pins.
            while (frames[j].length<=slot) frames[j].push({anchors:fit,visible:false});
            if (j===i-1) entrances.push({at,slot});
            const reading={anchors:fit,sparse:true,visible:true,partial:true,entranceFrame:at,profile:true,
              profileSpan:span(seed.anchors),inkEyes:seed.inkEyes,leftEyeOpacity:ref.leftEyeOpacity,
              rightEyeOpacity:ref.rightEyeOpacity,noseOpacity:0,mouthOpacity:0};
            frames[j][slot]=j===i-1 && j!==source.fitFrameIndex
              ? enteringLipOutline(reading,seed,fit,images[at],images[j],w,h,sx,sy) : reading;
          }
          last=fit;
        }
      }
    }
    return entrances;
  }

  const heldProfileMaxAge = 6200;

  function noseOverBackground(gray,w,h,sx,sy,point,lid,mouth,size) {
    const dx=mouth.x-lid.x, dy=mouth.y-lid.y, length=Math.hypot(dx,dy);
    if (!length) return false;
    const sign=dy*(point.x-lid.x)-dx*(point.y-lid.y)<0 ? -1 : 1;
    const ux=sign*dy/length, uy=-sign*dx/length;
    // A match on a nose's silhouette can still follow the outside edge.
    // Withhold the nose stamp if its center is already on the flat side.
    function brightness(across) {
      let sum=0;
      for (const along of [-.10,-.05,0,.05,.10]) {
        const x=Math.round((point.x+size*(ux*across-uy*along))*sx);
        const y=Math.round((point.y+size*(uy*across+ux*along))*sy);
        if (x<0 || x>=w || y<0 || y>=h) return NaN;
        sum+=gray[y*w+x];
      }
      return sum/5;
    }
    const outside=[0,.11,.22,.34].map(brightness);
    const inside=brightness(-.29);
    return Math.max(...outside)-Math.min(...outside)<=6 && Math.abs(inside-outside[0])>=12;
  }

  // Follow separately supported features of a measured profile. For a long
  // hold use a stricter match against a fixed, directly verified image.
  function followProfileMesh(ref, predicted, gray, w, h, sx, sy, held=false) {
    if (!ref?.shape?.data || !ref.profile || !ref.mouthOpacity || !ref.noseOpacity || ref.inkEyes || ref.inkLips) return;
    const eye=ref.leftEyeOpacity ? 'leftEye' : 'rightEye', other=eye==='leftEye'?'rightEye':'leftEye';
    if (ref[other+'Opacity']) return;
    const a=ref.anchors, size=ref.profileSpan;
    if (!(size*sx>=10)) return;
    const lid=a[eye], mouth=a.mouth, dx=mouth.x-lid.x, dy=mouth.y-lid.y;
    const distance=Math.hypot(dx,dy);
    if (distance<.35*size) return;
    const ux=dy/distance, uy=-dx/distance;
    const points={};
    for (const key of [eye,'nose','mouth']) {
      const p=a[key], next=predicted[key], votes=[];
      const search=held ? 3 : Math.max(4,Math.min(16,Math.ceil(size*sx*.36)));
      for (const [u,v] of [[0,0],[-.15,-.10],[.15,-.10],[-.13,.14],[.13,.14],[0,-.23],[0,.25]]) {
        const ox=size*(u*ux-v*uy), oy=size*(u*uy+v*ux);
        const source={x:(p.x+ox)*sx,y:(p.y+oy)*sy}, target={x:(next.x+ox)*sx,y:(next.y+oy)*sy};
        const hit=patchMotion(ref.gray,gray,w,h,source,search,target);
        if (hit && hit.error<(held ? Math.min(9,2+.12*hit.contrast) : Math.min(17,3+.15*hit.contrast))) votes.push({...hit,u,v});
      }
      const group=votes.map(v=>votes.filter(q=>Math.hypot(q.x-v.x,q.y-v.y)<2.5)).sort((a,b)=>b.length-a.length)[0];
      if (!group || group.length<3 || !group.some(v=>Math.hypot(v.u,v.v)<.19) ||
          !group.some(v=>group.some(q=>Math.hypot(v.u-q.u,v.v-q.v)*size*sx>=3))) continue;
      const avg=k=>group.reduce((t,v)=>t+v[k],0)/group.length;
      points[key]={x:p.x+avg('x')/sx,y:p.y+avg('y')/sy};
    }
    if (!points[eye] || !(points.nose || points.mouth)) return;
    const shift=p=>({x:p.x+points[eye].x-lid.x,y:p.y+points[eye].y-lid.y});
    for (const name of ['nose','mouth']) if (points[name]) {
      const q=shift(a[name]);
      if (Math.hypot(points[name].x-q.x,points[name].y-q.y)>(held?.16:.34)*size) delete points[name];
    }
    if (!points.nose && !points.mouth) return;
    const fittedMouth=points.mouth || shift(mouth);
    const noseOnBackground=points.nose && noseOverBackground(gray,w,h,sx,sy,points.nose,points[eye],fittedMouth,size);
    return {...featureVisibility(ref),anchors:Object.fromEntries(features.map(k=>[k,points[k] || shift(a[k])])),
      noseOpacity:Number(Boolean(points.nose)),mouthOpacity:Number(Boolean(points.mouth)),visible:true,partial:true,
      noseOnBackground:Boolean(noseOnBackground),
      shape:ref.shape,matchedFrame:ref.index};
  }

  // A measured head can be turning out of view before it meets the
  // still-photo profile threshold. Require independent depth, eyelid
  // foreshortening and nose displacement before hiding the far eye.
  function turningProfile(ref) {
    const {shape,anchors} = ref || {};
    if (!shape?.data || ref.profile || ref.manual) return;
    const m=shape.data;
    const lids=[[33,133],[263,362]].map(([a,b])=>{
      const x=(m[3*a]+m[3*b])/2,y=(m[3*a+1]+m[3*b+1])/2,z=(m[3*a+2]+m[3*b+2])/2;
      return {x,y,z,width:Math.hypot(m[3*a]-m[3*b],m[3*a+1]-m[3*b+1])};
    }).sort((a,b)=>a.z-b.z);
    const [near,far]=lids, depth=far.z-near.z;
    const profileSpan=Math.hypot(depth,near.x-far.x,near.y-far.y);
    const dx=far.x-near.x,dy=far.y-near.y,separation=Math.hypot(dx,dy);
    if (separation<3 || depth<.61*profileSpan || far.width>.58*near.width) return;
    const nose=anchors.nose;
    if (((nose.x-near.x)*dx+(nose.y-near.y)*dy)/(separation*separation)<1.12) return;
    const left=Math.hypot(near.x-anchors.leftEye.x,near.y-anchors.leftEye.y)<
      Math.hypot(near.x-anchors.rightEye.x,near.y-anchors.rightEye.y);
    return {...ref,profile:true,profileSpan,leftEyeOpacity:Number(left),rightEyeOpacity:Number(!left)};
  }

  function followTurningProfile(origin, state, predicted, gray, w, h, sx, sy) {
    const template=state?.template || origin;
    let fit=followProfileMesh(template,predicted,gray,w,h,sx,sy,Boolean(state?.stable));
    const eye=origin.leftEyeOpacity ? 'leftEye' : 'rightEye';
    const sample=track=>({...track,gray,index:origin.index});
    if (state?.stable) {
      const {recent}=state;
      // A blink or expression can spoil an old template. A recent frame where
      // all three features matched the locked template may fill a brief gap,
      // but only close to the predicted anchors and never by guessing again.
      if (recent && (!fit?.noseOpacity || !fit?.mouthOpacity)) {
        const check=followProfileMesh(recent,predicted,gray,w,h,sx,sy,true);
        const close=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)<.18*origin.profileSpan;
        if (check && close(check.anchors[eye],fit?.anchors[eye] || predicted[eye])) {
          if (!fit && check.noseOpacity && check.mouthOpacity &&
              ['nose','mouth'].every(key=>close(check.anchors[key],predicted[key]))) return {fit:check,state:{...state,recent:null}};
          if (fit && !fit.mouthOpacity && check.mouthOpacity && close(check.anchors.mouth,predicted.mouth)) {
            fit={...fit,anchors:{...fit.anchors,mouth:check.anchors.mouth},mouthOpacity:1};
            return {fit,state:{...state,recent:null}};
          }
        }
      }
      if (fit) return {fit,state:{...state,recent:fit.noseOpacity && fit.mouthOpacity ? sample(fit) : null}};
      return;
    }
    // While the shape is still changing, advance the template only after
    // separately matching the eye, nose and lip. Lock the template once it
    // stabilizes, so later guesses cannot drift onto a nearby edge or hair.
    if (!fit?.noseOpacity || !fit?.mouthOpacity) return;
    const shift=Math.hypot(fit.anchors[eye].x-template.anchors[eye].x,fit.anchors[eye].y-template.anchors[eye].y);
    const calm=shift<.10*origin.profileSpan && state ? state.calm+1 : 0;
    const next=sample(fit);
    return {fit,state:{template:next,recent:next,calm,stable:calm>=2}};
  }

  // Eye matches can carry the head past the edge, but cannot establish that
  // the lips are still exposed. Check separate patches along the last measured
  // mouth against the current pixels before painting its extrapolated shape.
  function mouthSupport(reference, anchors, gray, w, h, sx, sy) {
    const start = reference.anchors.mouth, end = anchors.mouth;
    const x = end.x*sx, y = end.y*sy;
    const margin = Math.min(x, y, w-1-x, h-1-y);
    if (margin <= 0) return 0;
    const eyes = reference.anchors;
    const dx = (eyes.rightEye.x-eyes.leftEye.x)*sx, dy = (eyes.rightEye.y-eyes.leftEye.y)*sy;
    const d = Math.hypot(dx, dy);
    const radius = Math.max(1, Math.min(4, Math.round(d*0.075)));
    const positions = [];
    for (const along of [0, -0.32, 0.32, -0.17, 0.17]) {
      if (positions.some(m => Math.abs(m.along-along)*d < 3)) continue;
      const offset = {x:along*dx, y:along*dy};
      const from = {x:start.x*sx+offset.x, y:start.y*sy+offset.y};
      const to = {x:x+offset.x, y:y+offset.y};
      const patch = patchMotion(reference.gray, gray, w, h, from, radius, to);
      if (!patch || patch.error > Math.min(15, 3+patch.contrast*0.13)) continue;
      positions.push({along, x:patch.x-(Math.round(to.x)-Math.round(from.x)),
        y:patch.y-(Math.round(to.y)-Math.round(from.y))});
    }
    // Require two independent regions to agree, including one on the lips
    // themselves. A shirt collar or a visible cheek alone is insufficient.
    for (const m of positions) {
      if (Math.abs(m.along) > 0.2) continue;
      if (positions.some(n => n !== m && Math.hypot(n.x-m.x,n.y-m.y) <= 1.6)) {
        const coverage = Math.min(1, margin / Math.max(4, d*0.20));
        return coverage*coverage*(3-2*coverage);
      }
    }
    return 0;
  }

  function trackingPixels(canvas, small) {
    const {width, height} = small.canvas;
    small.drawImage(canvas, 0, 0, width, height);
    return small.getImageData(0, 0, width, height).data;
  }

  function grayscale(rgba) {
    const gray = new Uint8Array(rgba.length/4);
    for (let i = 0; i < gray.length; i++) {
      const p = i * 4;
      gray[i] = (rgba[p]*0.299 + rgba[p+1]*0.587 + rgba[p+2]*0.114) * rgba[p+3]/255;
    }
    return gray;
  }

  function bodyTracker(source, body) {
    // A strong fit on a later video frame can also seed earlier frames. Only
    // transfer it when multiple parts of the torso agree on their movement.
    const ratio = Math.min(1, 224 / Math.max(source.width, source.height));
    const w = Math.max(1, Math.round(source.width * ratio)), h = Math.max(1, Math.round(source.height * ratio));
    const sx = w / source.width, sy = h / source.height;
    const small = surface(w, h, true);
    small.globalCompositeOperation = 'copy';
    const referenceIndex = body.frameIndex ?? source.fitFrameIndex ?? 0;
    let cache = poseCache.get(source);
    if (!cache || cache.pose !== body.pose || cache.referenceIndex !== referenceIndex) {
      cache = {pose:body.pose, referenceIndex, frames:new Map()};
      poseCache.set(source, cache);
    }
    const complete = cache.frames.size === source.frameCount;

    function bodyPixels(canvas) {
      // Video decoders sample fractional-pixel translations differently. Filter
      // high-frequency edges before checking independent body regions.
      const pixels = grayscale(trackingPixels(canvas,small));
      const filtered = pixels.slice();
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        const i = y*w+x;
        filtered[i] = (4*pixels[i] + 2*(pixels[i-1] + pixels[i+1] + pixels[i-w] + pixels[i+w]) +
          pixels[i-w-1] + pixels[i-w+1] + pixels[i+w-1] + pixels[i+w+1])/16;
      }
      return filtered;
    }

    // Reject a coincidental match against a new scene or newly visible head.
    // Compare a wider area than the small, high-contrast motion patches.
    function similar(before, after, x, y, shift, radius) {
      let n = 0, error = 0;
      for (let j = -radius; j <= radius; j += 2) for (let i = -radius; i <= radius; i += 2) {
        const px = Math.round(x) + i, py = Math.round(y) + j;
        const qx = px + shift.x, qy = py + shift.y;
        if (Math.min(px, py, qx, qy) < 0 || Math.max(px,qx) >= w || Math.max(py,qy) >= h) continue;
        error += Math.abs(before[py*w+px] - after[qy*w+qx]);
        n++;
      }
      return n >= 9 && error/n <= 13;
    }
    function translated(template, next) {
      const {pose, pixels} = template;
      const dx = pose.hip.x - pose.shoulder.x, dy = pose.hip.y - pose.shoulder.y;
      const length = Math.hypot(dx, dy);
      const samples = [];
      for (const along of [0.04, 0.35, 0.68, 0.94]) for (const side of [-0.33, 0, 0.33]) {
        samples.push({x:(pose.shoulder.x + along*dx + side*pose.span*dy/length)*sx,
          y:(pose.shoulder.y + along*dy - side*pose.span*dx/length)*sy});
      }
      const radius = Math.min(20, Math.max(7, Math.round(pose.span*sx*0.55)));
      const offsets = samples.map(p => patchMotion(pixels, next, w, h, p, radius)).filter(Boolean);
      const matches = offsets.map(a => offsets.filter(b => Math.hypot(a.x-b.x, a.y-b.y) <= 2))
        .sort((a,b) => b.length-a.length)[0];
      if (!matches || matches.length < Math.max(4, offsets.length*0.6)) return null;
      const shift = {x:Math.round(matches.reduce((n,d) => n+d.x, 0)/matches.length),
        y:Math.round(matches.reduce((n,d) => n+d.y, 0)/matches.length)};
      if (samples.filter(p => similar(pixels, next, p.x, p.y, shift, 6)).length < 10) return null;
      const move = p => p && ({x:p.x + shift.x/sx, y:p.y + shift.y/sy});
      const facePoints = pose.facePoints.map(move);
      if (pose.head) {
        if (!similar(pixels, next, pose.head.x*sx, pose.head.y*sy, shift,
            Math.max(5, Math.min(28, Math.round(pose.span*sx*0.35))))) return null;
      } else if (!(['x','y'].some(axis => facePoints.every(p => p[axis] < 0) ||
          facePoints.every(p => p[axis] > (axis === 'x' ? source.width : source.height))))) return null;
      const arms = pose.arms.map(arm => arm.map(p => p && similar(pixels, next, p.x*sx, p.y*sy, shift, 5) ? move(p) : null));
      return {...pose, facePoints, head:move(pose.head), shoulder:move(pose.shoulder), hip:move(pose.hip),
        arms:arms.map(arm => arm[0] ? arm : [null, null, null])};
    }

    const reference = complete ? null : {pose:body.pose, pixels:bodyPixels(body.reference || source.poster)};
    let last;
    return async (canvas, index, signal, faceTrack) => {
      if (complete) return cache.frames.get(index);
      const pixels = bodyPixels(canvas);
      let pose = cache.frames.get(index);
      if (!cache.frames.has(index)) {
        let detectorFailed = false;
        if (index === referenceIndex) pose = body.pose;
        else {
          pose = null;
          try {
            // A torso fitted to a visible face stays associated with that
            // person, including when the user turns their face paint off.
            const anchors = faceTrack?.visible ? faceTrack.anchors : null;
            const detectPose = () => body.subject
              ? anchors && window.ClownBodyArt.detect(canvas, {faces:[anchors]})
              : window.ClownBodyArt.detect(canvas);
            if (body.subject || !(await window.ClownMesh.detect(canvas, 'FRAME')).length) {
              signal.throwIfAborted();
              // Occasionally measure arm and torso angles again. Between
              // measurements, matching image patches keep the paint steady.
              const refresh = body.subject && anchors && index % 4 === 0;
              if (refresh) pose = await detectPose();
              if (!pose) {
                pose = (last && index % 12 !== 0 && translated(last, pixels)) || translated(reference, pixels);
                if (pose && body.subject && anchors &&
                    Math.hypot(anchors.nose.x-pose.head.x, anchors.nose.y-pose.head.y) > pose.span*0.4) pose = null;
                if (!pose && !refresh) pose = await detectPose();
              }
            }
          } catch {
            detectorFailed = true;
            signal.throwIfAborted();
          }
        }
        signal.throwIfAborted();
        if (!detectorFailed) cache.frames.set(index, pose);
      }
      last = pose ? {pose, pixels} : null;
      return pose;
    };
  }

  // Compare adjacent measured lips after aligning the head by its eye line.
  // One weight for the entire contour keeps the inner and outer lips together.
  function steadyLips(data, anchors, previous) {
    if (!previous?.data) return;
    const old = previous.anchors, start = old.leftEye, end = anchors.leftEye;
    const dx = old.rightEye.x - start.x, dy = old.rightEye.y - start.y;
    const ux = anchors.rightEye.x - end.x, uy = anchors.rightEye.y - end.y;
    const length2 = dx*dx + dy*dy;
    const eyeSpan = Math.hypot(ux, uy);
    if (length2 < 1 || Math.hypot(end.x-start.x, end.y-start.y) > eyeSpan) return;
    const a = (dx*ux + dy*uy) / length2, b = (dx*uy - dy*ux) / length2;
    const band = Math.min(4, 0.04 * eyeSpan);
    const offsets = [];
    let largest = 0;
    for (const index of window.ClownPaint.lipIndices) {
      const i = 3 * index;
      const x = previous.data[i] - start.x, y = previous.data[i+1] - start.y;
      const ox = end.x + a*x - b*y - data[i], oy = end.y + b*x + a*y - data[i+1];
      largest = Math.max(largest, Math.hypot(ox, oy));
      // An expression change gets the current measurement with no delay.
      if (largest >= band) return;
      offsets.push([i, ox, oy]);
    }
    const weight = 0.7 * (1 - (largest/band)**2);
    for (const [i, ox, oy] of offsets) {
      data[i] += ox * weight;
      data[i+1] += oy * weight;
    }
  }

  // Keep visibility with the frame measurement, so a profile can turn back
  // towards the camera without permanently hiding an eye on later frames.
  function featureVisibility(face) {
    const profile = Boolean(face.profile), fallback = profile ? 0 : 1;
    return {profile, profileSpan:face.profileSpan, profileCheek:face.profileCheek, croppedEyeReach:face.croppedEyeReach, inkLips:face.inkLips, inkEyes:face.inkEyes,
      leftEyeOpacity:face.leftEyeOpacity ?? fallback, rightEyeOpacity:face.rightEyeOpacity ?? fallback,
      noseOpacity:face.noseOpacity ?? fallback, mouthOpacity:face.mouthOpacity ?? fallback};
  }

  function alignProfileEye(face, tracked, key) {
    const dx = tracked[key].x-face.anchors[key].x, dy = tracked[key].y-face.anchors[key].y;
    if (Math.hypot(dx,dy) > span(face.anchors)*0.42) return face;
    // Keep most of the measured pixel motion while accepting slow corrections
    // from the detector. Preserve this frame's freshly measured scale and roll.
    const shift = p => ({...p,x:p.x+dx*0.70,y:p.y+dy*0.70});
    return {...face, anchors:Object.fromEntries(features.map(k => [k,shift(face.anchors[k])])),
      profileCheek:face.profileCheek && shift(face.profileCheek)};
  }

  // Recheck a sudden sparse reading against a crop centered on the observed
  // motion. This can recover a mesh when a turn confused the full-image scan.
  async function recheckSparseTurn(canvas, prediction, candidate, signal) {
    if (!candidate || candidate.mesh || candidate.profile || candidate.inkEyes || candidate.inkLips ||
        !(prediction.support >= 3) || !window.ClownMesh?.detectInBox) return;
    const a=prediction.anchors, size=span(a);
    if (size<24) return;
    const errors=face=>features.map(key=>Math.hypot(a[key].x-face.anchors[key].x,a[key].y-face.anchors[key].y));
    const original=errors(candidate);
    if (original.filter(error=>error>.22*size).length<2 || original[2]>.42*size) return;
    const side=3*size;
    const x=(a.leftEye.x+a.rightEye.x+a.nose.x+a.mouth.x)/4;
    const y=(a.leftEye.y+a.rightEye.y+2*a.nose.y)/4;
    const box={x:x-side/2,y:y-side/2,width:side,height:side};
    let fits;
    try {
      fits=await window.ClownMesh.detectInBox(canvas,box,signal);
    } catch {
      signal.throwIfAborted();
      return null;
    }
    if (fits.length!==1) return null;
    const result=window.ClownPhoto.profileFromMesh(fits[0],canvas.width,canvas.height);
    const retried=errors(result), sum=values=>values.reduce((total,v)=>total+v,0);
    if (retried.every(error=>error<.35*size) && sum(retried)<.75*sum(original)) return result;
    return null;
  }

  function packMesh(face, previous) {
    const visibility = featureVisibility(face);
    if (!face.mesh) return {anchors:face.anchors, sparse:true, ...visibility};
    const data = new Float32Array(face.mesh.length*3);
    face.mesh.forEach((p,i) => { data[3*i]=p.x; data[3*i+1]=p.y; data[3*i+2]=p.z; });
    if (visibility.mouthOpacity && previous?.mouthOpacity) steadyLips(data, face.anchors, previous);
    return {anchors:face.anchors, swapped:face.swapped, scanRotation:face.scanRotation, data, ...visibility};
  }

  function unpackMesh(track, fallback) {
    if (track.sparse) return track.profile || track.inkLips || track.inkEyes ? track : window.ClownMesh.referenceFace();
    if (!track.data) return fallback;
    const mesh = Array.from({length:track.data.length/3}, (_,i) =>
      ({x:track.data[3*i], y:track.data[3*i+1], z:track.data[3*i+2]}));
    return {anchors:track.anchors, swapped:track.swapped, mesh};
  }

  function sceneChanged(before, after) {
    if (!before) return false;
    let sum = 0, changed = 0, samples = 0;
    for (let i = 0; i < after.length; i += 7) {
      const delta = Math.abs(before[i]-after[i]);
      sum += delta;
      if (delta > 24) changed++;
      samples++;
    }
    return sum > 32*samples && changed > 0.33*samples;
  }

  // A whole-frame average hides a small person entering at one edge. Measure
  // the busiest tile too before borrowing a fit for one short frame.
  function quietMotion(before, after, w, h) {
    let peak = 0, total = 0, count = 0;
    for (let y = 0; y < h; y += 16) for (let x = 0; x < w; x += 16) {
      let delta = 0, samples = 0;
      for (let row = y; row < Math.min(h,y+16); row += 2) {
        for (let col = x; col < Math.min(w,x+16); col += 2) {
          const k = row*w+col;
          delta += Math.abs(before[k]-after[k]);
          samples++;
        }
      }
      peak = Math.max(peak, delta/samples);
      total += delta; count += samples;
    }
    return {mean:total/count, peak};
  }

  // Sample the same face-relative locations at different scales and angles.
  // This gives the matcher some appearance evidence when two people cross or
  // a cut makes their old screen coordinates meaningless.
  function appearance(anchors, gray, w, h, sx, sy) {
    const {leftEye, rightEye, nose} = anchors;
    const dx = rightEye.x-leftEye.x, dy = rightEye.y-leftEye.y;
    const down = Math.sign(dx*(nose.y-leftEye.y)-dy*(nose.x-leftEye.x)) || 1;
    const values = [];
    for (let row = -2; row <= 4; row++) for (let col = -3; col <= 3; col++) {
      const along = 0.5 + col*0.22, below = down*row*0.27;
      const x = Math.round((leftEye.x+along*dx-below*dy)*sx);
      const y = Math.round((leftEye.y+along*dy+below*dx)*sy);
      values.push(x >= 0 && x < w && y >= 0 && y < h ? gray[y*w+x] : -1);
    }
    return values;
  }

  function appearanceError(a, b) {
    if (!a || !b) return 1;
    let count = 0, sa = 0, sb = 0, aa = 0, bb = 0, ab = 0;
    for (let i = 0; i < a.length; i++) {
      if (a[i] < 0 || b[i] < 0) continue;
      count++; sa += a[i]; sb += b[i];
      aa += a[i]*a[i]; bb += b[i]*b[i]; ab += a[i]*b[i];
    }
    const energy = Math.sqrt(Math.max(0, count*aa-sa*sa)*Math.max(0,count*bb-sb*sb));
    return count >= 18 && energy > count*count*64 ? 1-(count*ab-sa*sb)/energy : 1;
  }

  // Sparse illustration fits can agree on both eyes while extrapolating very
  // different noses. Never paint the same eye pair twice on a transition.
  function overlapsFace(a, b) {
    if (window.ClownMesh.sameFace(a,b)) return true;
    const left = a.anchors, right = b.anchors;
    const small = Math.min(span(left),span(right)), large = Math.max(span(left),span(right));
    if (small < large*0.48) return false;
    const eyeCenterX = left.leftEye.x + left.rightEye.x - right.leftEye.x - right.rightEye.x;
    const eyeCenterY = left.leftEye.y + left.rightEye.y - right.leftEye.y - right.rightEye.y;
    return Math.hypot(eyeCenterX,eyeCenterY) < small*0.95;
  }

  function supersedesEarlyFit(profile, sparse) {
    if (!profile?.mesh || !profile.profile) return false;
    const ratio=span(profile.anchors)/span(sparse);
    if (ratio<.8 || ratio>1.42) return false;
    const eye=profile.leftEyeOpacity ? 'leftEye' : 'rightEye';
    return [[eye,.45],['nose',.60],['mouth',.67]].every(([key,radius])=>{
      const p=profile.anchors[key], q=sparse[key];
      return Math.hypot(p.x-q.x,p.y-q.y)<radius*profile.profileSpan;
    });
  }

  function tracker(source, faces, discoverFaces) {
    const manual = faces.map(face => Boolean(face.manuallyPlaced));
    const bases = faces.map(face => {
      const guide = face.guideAnchors;
      if (guide && (face.detected || (face.geometry?.mesh && !face.geometry.inferred)) &&
          Math.hypot(face.anchors.nose.x-guide.nose.x, face.anchors.nose.y-guide.nose.y) < Math.max(8,span(guide)*1.4)) return guide;
      return face.anchors;
    });
    const referenceIndex = source.fitFrameIndex ?? 0;
    const placeholder = source.fitDetected === false && faces.length === 1 && !manual[0];
    const signature = JSON.stringify([bases, manual, faces.map(featureVisibility), referenceIndex, placeholder, discoverFaces]);
    let cache = trackingCache.get(source);
    if (!cache || cache.signature !== signature) {
      cache = {signature, frames:[], subjects:faces, images:[], delays:[]};
      trackingCache.set(source,cache);
    }
    const allCached = cache.frames.length === source.frameCount;
    const references = [], identities = [], gaps = [], held = [], turning = [];
    let previous = [], prevGray, rotation = 0, lastScan = -1, lastDeep = -1, elapsed = 0;
    const ratio = Math.min(1, 224/Math.max(source.width,source.height));
    const w = Math.max(1, Math.round(source.width*ratio)), h = Math.max(1, Math.round(source.height*ratio));
    const sx = w/source.width, sy = h/source.height;
    const small = surface(w,h,true);
    small.globalCompositeOperation = 'copy';

    // Keep at most 8 MiB of grayscale samples for reusing a manual edit in
    // either direction. The face detector still works at its normal resolution.
    const fraction = Math.min(1, Math.sqrt(8 * 1024 * 1024 / (w*h*source.frameCount)));
    cache.width = Math.max(1,Math.floor(w*fraction));
    cache.height = Math.max(1,Math.floor(h*fraction));

    if (!allCached && referenceIndex > 0 && source.fitPoster && !placeholder) {
      const posterGray = grayscale(trackingPixels(source.fitPoster,small));
      bases.forEach((anchors,i) => { identities[i] = appearance(anchors,posterGray,w,h,sx,sy); });
    }

    async function follow(canvas,index,signal,delay) {
      if (allCached) return cache.frames[index];
      const rgba = trackingPixels(canvas,small), gray = grayscale(rgba);
      const cut = sceneChanged(prevGray, gray);
      const atFit = index === referenceIndex && !placeholder;
      // Long-held frames deserve a fresh measurement even at low frame rates.
      elapsed += Math.max(20, Number(delay) || 100);
      const priorAppearance = references.map(ref => ref?.appearance);
      if (cut) { references.fill(null); held.fill(null); turning.fill(null); }
      let tracks = cache.frames[index];
      let predictions, search, redrawn, corrected;
      if (!tracks) {
        const slots = Math.max(bases.length, previous.length);
        predictions = Array.from({length:slots}, (_,i) => {
          const old = previous[i];
          const anchors = (atFit && bases[i]) || old?.anchors || bases[i];
          if (!old?.visible || cut || atFit) return {anchors};
          return predict(anchors, prevGray, gray, w, h, sx, sy, old);
        });
        const change = prevGray && !cut && !atFit && quietMotion(prevGray,gray,w,h);
        const calm = change && change.mean < 4 && change.peak < 37;
        const visible = previous.filter(track => track.visible);
        const canBorrow = calm && elapsed-lastScan < 150 && change.peak < (visible.length ? 25 : 16) &&
          previous.every((track,i) => !track.visible || (predictions[i].support >= 3 && !track.profile &&
            !track.partial && !track.inkLips && !nearEdge(track.anchors,source.width,source.height)));
        if (canBorrow) {
          tracks = previous.map((track,i) => track.visible
            ? {anchors:predictions[i].anchors, visible:true, shape:track.shape || track, ...featureVisibility(track)}
            : track);
        } else {
          search = !index || cut || atFit || elapsed-lastDeep >= (calm ? 460 : 240);
          if (!search && calm && change.peak < 30 && elapsed-lastScan < 150 && visible.length &&
              visible.every(track => track.inkLips) && window.ClownPhoto?.drawingFaces) {
            const hints = previous.flatMap((track,i) => track.visible && !track.profile && predictions[i].matched
              ? [{anchors:predictions[i].anchors,inferred:true}] : []);
            const ink = window.ClownPhoto.drawingFaces(canvas,hints).filter(face => face.inkLips);
            if (ink.length === visible.length &&
                visible.every(old => ink.filter(face => overlapsFace(old,face)).length === 1)) redrawn = ink;
          }
          if (search) lastDeep = elapsed;
          if (!redrawn) lastScan = elapsed;
        }
      }
      if (!tracks) {
        let candidates = [];
        try {
          candidates = redrawn || (window.ClownPhoto?.animationFaces
            ? await window.ClownPhoto.animationFaces(canvas,signal,{search,sequence:true,rotation:cut ? 0 : rotation,
                photographic:cut ? [] : references.filter((ref,i)=>previous[i]?.visible && ref?.shape?.data &&
                  index-ref.index<=6 && !ref.inkEyes && !ref.inkLips)})
            : await window.ClownMesh.detect(canvas,'FRAME'));
        } catch { signal.throwIfAborted(); }
        signal.throwIfAborted();
        candidates = candidates.filter((face,j) => !candidates.slice(0,j).some(other => overlapsFace(face,other)));
        const looks = candidates.map(face => appearance(face.anchors,gray,w,h,sx,sy));
        const pairs = [];
        predictions.forEach(({anchors},i) => {
          if (i >= bases.length && (!previous[i]?.visible && gaps[i] > 2 || cut || atFit)) return;
          candidates.forEach((candidate,j) => {
            // A profile's projected eye gap collapses as the head turns.
            // Use the measured 3D eye span when comparing two physical meshes.
            const prior=previous[i], measuredPair=candidate.mesh && (prior?.data || prior?.shape?.data);
            const eyeSpan = Math.max(1,(measuredPair && prior.profileSpan) || span(anchors));
            const newSpan = Math.max(1,(measuredPair && candidate.profileSpan) || span(candidate.anchors));
            const separation = Math.hypot(candidate.anchors.nose.x-anchors.nose.x, candidate.anchors.nose.y-anchors.nose.y);
            const local = separation/Math.max(8,eyeSpan,newSpan) + Math.abs(Math.log(newSpan/eyeSpan));
            const error = Math.min(appearanceError(priorAppearance[i],looks[j]), appearanceError(identities[i],looks[j]));
            const acquainted = Boolean(identities[i] || references[i]);
            const discontinuity = cut || (!atFit && (gaps[i] > 3 || (index < referenceIndex && !references[i])));
            // At the editor's chosen frame the four anchors define the wearer.
            // On a new shot require face-relative evidence before transferring
            // that person's edits. Other people can start their own tracks.
            if (atFit && local > 1.25) return;
            if (!atFit && acquainted && discontinuity && error > 0.40 && (cut || !overlapsFace({anchors},candidate))) return;
            const firstDetection = placeholder && i === 0 && !acquainted;
            if (!firstDetection && local > 1.75 && (i >= bases.length || error > 0.32)) return;
            const unregistered = i >= bases.length ? 0.35 : 0;
            pairs.push({i,j,cost:atFit ? local : Math.min(3,local)*0.55 + error + unregistered});
          });
        });
        const matches = new Map(), used = new Set();
        for (const {i,j} of pairs.sort((a,b) => a.cost-b.cost)) {
          if (!matches.has(i) && !used.has(j)) { matches.set(i,j); used.add(j); }
        }
        // Leave at most one extra model call per frame, even in group clips.
        if (!cut && !atFit) for (const [slot,j] of matches) {
          const ref=references[slot];
          if (!previous[slot]?.visible || !ref?.shape?.data || index-ref.index>5 || ref.profile) continue;
          const fit=await recheckSparseTurn(canvas,predictions[slot],candidates[j],signal);
          if (fit===undefined) continue;
          if (fit && !candidates.some((other,k)=>k!==j && overlapsFace(fit,other))) corrected={slot,fit};
          break;
        }
        // A thin ink outline can disappear in the detector thumbnail. A
        // previous drawn face justifies checking nearby current pixels even
        // if a crop change gave the new reading a different tracking slot.
        const priorInk=previous.filter(track=>track.visible && track.inkLips);
        if (priorInk.length && Math.max(canvas.width,canvas.height)>216 && window.ClownPhoto?.drawingFaces) {
          const continuing=new Set();
          for (const [slot,j] of matches) {
            if (!cut && previous[slot]?.visible && previous[slot].inkLips) continuing.add(j);
          }
          const resolutions=candidates.map((face,j)=>{
            if (face.inkLips || face.mesh || face.profile || face.mouthOpacity===0) return 0;
            if (continuing.has(j)) return 320;
            const nearby=priorInk.filter(old=>old.inkEyes?.[0] && old.inkEyes[1] && overlapsFace(old,face));
            return nearby.length===1 ? 384 : 0;
          });
          // Prioritize the established sampling scale for a continuous fit.
          // Even in a group there is at most one additional pixel read.
          const detail=resolutions.includes(320) ? 320 : Math.max(0,...resolutions);
          if (detail) {
            const measured=window.ClownPhoto.drawingFaces(canvas,candidates,detail);
            candidates=candidates.map((face,j)=>{
              const ink=measured[j];
              if (!resolutions[j] || !ink?.inkLips) return face;
              return continuing.has(j) || (ink.inkEyes?.[0] && ink.inkEyes[1]) ? ink : face;
            });
          }
        }
        tracks = predictions.map(({anchors, matched, support},i) => {
          const j = matches.get(i), old = previous[i];
          if (atFit && i < bases.length) {
            // A hand placement is authoritative even when the detector nearby
            // has a different idea of the four points.
            const fit = faces[i], candidate = candidates[j];
            return {anchors:bases[i], visible:true, measured:true,
              scanRotation:candidate?.scanRotation ?? fit.geometry?.scanRotation,
              ...featureVisibility(fit.profile || fit.manuallyPlaced ? fit : candidate || fit)};
          }
          const ref = references[i];
          let candidate = candidates[j];
          if (!cut && ref?.profile && old?.visible && !candidate?.mesh && elapsed-ref.elapsed<=heldProfileMaxAge) {
            const observed=index-ref.index<=8 && followProfileMesh(ref,anchors,gray,w,h,sx,sy);
            if (observed && !candidates.some(face=>face!==candidate && face.mesh && overlapsFace(observed,face))) {
              // Seed only from a frame whose three exposed regions still agree
              // with the original measurement. Continuations never reseed it.
              if (observed.noseOpacity && observed.mouthOpacity) held[i]={...observed,gray,index:ref.index};
              return observed;
            }
            const seed=held[i];
            const continued=seed?.index===ref.index && followProfileMesh(seed,anchors,gray,w,h,sx,sy,true);
            if (continued && !candidates.some(face=>face!==candidate && face.mesh && overlapsFace(continued,face))) return continued;
            held[i]=null;
          }
          if (!cut && ref?.profile && (ref.leftEyeOpacity || ref.rightEyeOpacity) && old?.visible && candidate && !candidate.mesh && index-ref.index <= 2) {
            const key = ref.leftEyeOpacity > ref.rightEyeOpacity ? 'leftEye' : 'rightEye';
            const eyeFit = followPartial(ref, old.anchors, gray, w, h, sx, sy);
            if (eyeFit && candidate.profile && candidate[key+'Opacity'] > 0) {
              candidate = alignProfileEye(candidate,eyeFit,key);
            } else if (eyeFit && !candidate.profile && candidate.noseOpacity !== 0) {
              // A lone sparse frontal estimate can invent a second eye on the
              // same profile. Keep the verified eye until another frame agrees.
              return {anchors:eyeFit, visible:true, partial:true, matchedFrame:ref.index, shape:ref.shape,
                ...featureVisibility(ref), mouthOpacity:ref.mouthOpacity && mouthSupport(ref,eyeFit,gray,w,h,sx,sy)};
            }
          }
          const turn=!cut && old?.visible && !manual[i] && !candidate?.mesh &&
            elapsed-ref?.elapsed<=heldProfileMaxAge && turningProfile(ref);
          if (turn && (turning[i] || index-ref.index<=2)) {
            const following=followTurningProfile(turn,turning[i],anchors,gray,w,h,sx,sy);
            if (following && !candidates.some(face=>face!==candidate && face.mesh && overlapsFace(following.fit,face))) {
              turning[i]=following.state;
              return following.fit;
            }
            turning[i]=null;
          }
          const boundary = ref && !cut && (ref.profile || nearEdge(anchors,source.width,source.height) || nearEdge(ref.anchors,source.width,source.height));
          // A four-point detector can confidently invent a second eye when a
          // real one leaves the image. Prefer matching the visible parts of the
          // last full mesh to the current pixels in that case.
          const preferPartial = boundary && ref.shape?.data && !candidate?.mesh && !candidate?.profile;
          if (candidate && !preferPartial) {
            return {...packMesh(candidate, !cut && old?.visible ? old : null), visible:true, measured:true};
          }
          if (boundary) {
            const exit=(gaps[i] || 0)<3 && followExitingEye(ref,old,gray,w,h,sx,sy);
            if (exit && !candidates.some(face=>overlapsFace(exit,face))) return exit;
            if (old?.croppedEye && !candidate) return {anchors,visible:false,croppedEye:old.croppedEye};
            const smallFullFit = support >= 3 && span(anchors)*sx < 18 && features.every(k => {
              const x = anchors[k].x*sx, y = anchors[k].y*sy;
              return Math.min(x, y, w-x, h-y) >= 4;
            });
            const estimate = smallFullFit ? anchors : (gaps[i] || 0) < 3 &&
              followPartial(ref, old?.anchors || anchors, gray, w, h, sx, sy);
            const competes = estimate && candidates.some(face =>
              (!preferPartial || face.mesh) && overlapsFace({anchors:estimate},face));
            if (estimate && !competes) {
              if (preferPartial) candidates.forEach((face,k) => {
                if (!face.mesh && overlapsFace({anchors:estimate},face)) used.add(k);
              });
              return {anchors:estimate, visible:true, partial:true, matchedFrame:ref.index, shape:ref.shape,
                ...featureVisibility(ref), mouthOpacity:ref.mouthOpacity && Math.min(ref.mouthOpacity,mouthSupport(ref,estimate,gray,w,h,sx,sy))};
            }
          }
          if (candidate && !old?.visible) return {...packMesh(candidate), visible:true, measured:true};
          // Allow a brief model dropout between discovery scans. Manual points
          // can keep tracking longer while multiple local patches still agree.
          // Before the placement frame, a person can appear under a
          // temporary discovery slot. If their profile is then measured in a
          // registered slot, the old sparse prediction must not paint twice.
          const registeredProfile=!cut && index<referenceIndex && i>=bases.length && ref?.shape?.sparse &&
            !ref.inkLips && !ref.inkEyes && !ref.profile && pairs.some(pair=>pair.i===i &&
              faces.some((_,slot)=>matches.get(slot)===pair.j) && supersedesEarlyFit(candidates[pair.j],anchors));
          if (!cut && ref && matched && (manual[i] || index-ref.index <= 5) &&
              !registeredProfile && !candidates.some(face => overlapsFace({anchors},face))) {
            return {anchors, visible:true, shape:ref.shape, ...featureVisibility(ref),
              mouthOpacity:ref.mouthOpacity && Math.min(ref.mouthOpacity,mouthSupport(ref,anchors,gray,w,h,sx,sy))};
          }
          return {anchors, visible:false};
        });
        // A lost patch can reattach to the same lips as a continuing wearer
        // when neither face is measured on this frame. Keep the continuous
        // track if the independent nose and mouth projections coincide.
        tracks.forEach((track,i) => {
          if (!track.partial || previous[i]?.visible) return;
          const occupied = tracks.some((other,j) => {
            if (j === i || !other.visible || (!other.measured && !previous[j]?.visible)) return false;
            const distance = Math.min(span(track.anchors),span(other.anchors));
            return overlapsFace(track,other) && ['nose','mouth'].every(key =>
              Math.hypot(track.anchors[key].x-other.anchors[key].x,track.anchors[key].y-other.anchors[key].y) < distance*.65);
          });
          if (occupied) tracks[i] = {anchors:track.anchors,visible:false};
        });
        if (discoverFaces) {
          for (let j = 0; j < candidates.length; j++) {
            const candidate=candidates[j];
            if (used.has(j) || tracks.some(t => t.visible && overlapsFace(t,candidate))) continue;
            // A full mesh can also land on a forehead during a dip or hand
            // occlusion. Require a close match to the established trajectory
            // before using the continuing sparse face to veto a new wearer.
            if (!cut && candidate.mesh && !candidate.profile && tracks.some((track,i)=>{
              const old=previous[i];
              if (!old?.visible || !old.measured || !track.measured || !track.sparse || track.profile ||
                  track.inkEyes || track.inkLips) return false;
              const a=track.anchors, b=old.anchors;
              const distance=span(a);
              return features.filter(k=>Math.hypot(a[k].x-b[k].x,a[k].y-b[k].y)<.31*distance).length>=3 &&
                window.ClownPhoto.overlapsForehead?.(candidate.anchors,a);
            })) continue;
            let i = tracks.findIndex((t,k) => k >= bases.length && !t.visible);
            if (i === -1) i = tracks.length;
            if (i >= bases.length + 8) break;
            tracks[i] = {...packMesh(candidates[j]), visible:true, measured:true};
          }
        }
      }
      if (!cache.images[index]) {
        if (cache.width === w && cache.height === h) cache.images[index] = gray;
        else {
          const pixels = new Uint8Array(cache.width * cache.height);
          for (let y=0; y<cache.height; y++) for (let x=0; x<cache.width; x++) {
            pixels[y*cache.width+x] = gray[Math.floor(y*h/cache.height)*w + Math.floor(x*w/cache.width)];
          }
          cache.images[index] = pixels;
        }
      }
      cache.delays[index] = delay;
      tracks.forEach((track,i) => {
        if (track.measured) {
          const sample = appearance(track.anchors,gray,w,h,sx,sy);
          references[i] = {gray, anchors:track.anchors, appearance:sample, shape:track.data || track.sparse ? track : null,
            ...featureVisibility(track), manual:atFit && manual[i], index, elapsed};
          held[i]=null;
          turning[i]=null;
          if (i < bases.length && (!identities[i] || atFit)) identities[i] = sample;
        }
        gaps[i] = track.visible ? 0 : (gaps[i] || 0)+1;
      });
      rotation = tracks.find(track => track.visible && track.scanRotation != null)?.scanRotation ?? (cut ? 0 : rotation);
      previous = tracks;
      prevGray = gray;
      // The crop repairs this frame's sparse measurement. The full scan
      // still decides when to switch pose on subsequent frames.
      cache.frames[index] = tracks.map((track,i)=>{
        const fit=i===corrected?.slot && track.measured && track.sparse
          ? {...packMesh(corrected.fit),visible:true,measured:true} : track;
        if (fit.visible && fit.mouthOpacity && !fit.profile && !fit.inkEyes && !fit.inkLips && !manual[i] &&
            blueMouthCover(rgba,w,h,sx,sy,fit.anchors)) return {...fit,mouthCovered:true};
        return fit;
      });
      return cache.frames[index];
    }
    return {bases, follow, cache};
  }

  // A detector can introduce a wearer in a spare slot before settling on
  // their registered slot. Resolve only pixel-verified continuous segments
  // with one registered wearer and an empty destination in this frame.
  function normalizeTrackedWearers(source,cache) {
    const registered=cache.subjects.length;
    if (!registered || !cache.frames.some(row=>row.some((t,i)=>i>=registered && t.visible))) return;
    const moments=indexMoments(source,cache), owners=new Map();
    for (const frame of moments) for (const person of frame.people) {
      if (!person || person.slot>=registered) continue;
      const owner=owners.get(person.segment);
      owners.set(person.segment,owner===undefined || owner===person.slot ? person.slot : -1);
    }
    for (const [i,frame] of moments.entries()) {
      const row=cache.frames[i];
      for (const person of frame.people) {
        if (!person || person.slot<registered) continue;
        const owner=owners.get(person.segment);
        if (owner==null || owner<0 || row[owner]?.visible) continue;
        [row[owner],row[person.slot]]=[row[person.slot],row[owner]];
      }
    }
    delete cache.moments;
  }

  // An isolated eye or mouth after a cut need not identify a person. Carry
  // only a palette choice into such a close-up. Never copy the prior fit,
  // intensity, visibility edits or identity. Full new faces use the usual
  // arrival look unless a brief gap is bracketed by the same known wearer.
  function soloLookSource(cache,index) {
    if (cache.subjects.length<2) return;
    if (!cache.soloLooks) {
      const solo=cache.frames.map(row=>{
        let solo=-1, remaining=-1;
        for (const [slot,track] of row.entries()) {
          if (!track?.visible) continue;
          solo=solo===-1 ? slot : -2;
          if (!track.croppedEye) remaining=remaining===-1 ? slot : -2;
        }
        // A departing eyelid still gets its own paint. When exactly one
        // registered wearer remains in view, their look can carry into a crop.
        if (solo===-2 && remaining>=0 && remaining<cache.subjects.length) return remaining;
        return solo;
      });
      let last;
      cache.soloLooks=solo.map((slot,i)=>{
        if (slot===-2) last=undefined;
        if (slot<0) return;
        if (slot<cache.subjects.length) { last=slot; return; }
        const track=cache.frames[i][slot];
        if (last!=null && (features.some(key=>track[key+'Opacity']===0) ||
            solo[i+1]===last || solo[i+2]===last && solo[i+1]===slot)) return last;
        last=undefined;
      });
    }
    return cache.soloLooks[index];
  }

  function facesAt(source, index) {
    const cache=trackingCache.get(source);
    return cache?.ready ? frameFaces(source,cache,index) : null;
  }

  function frameFaces(source,cache,index) {
    const tracks = cache?.frames[index];
    if (!tracks) return null;
    const wearerIds = cache.frames.length===source.frameCount ? indexWearers(source,cache).ids[index] : null;
    return tracks.flatMap((track,i) => {
      if (!track.visible) return [];
      const shape = track.shape || track;
      const poster = cache.subjects[i]?.geometry;
      const face = shape.data ? unpackMesh(shape) : !shape.sparse && !poster?.inferred && poster;
      const mesh = face?.mesh && (shape === track && shape.data ? face.mesh : window.ClownMesh.warp(face,track.anchors));
      return [{anchors:track.anchors, ...paintVisibility(track), mesh:mesh || undefined,
        swapped:face?.swapped, lookSource:i>=cache.subjects.length ? soloLookSource(cache,index) : undefined,
        slot:i, subjectIndex:i < cache.subjects.length ? i : undefined, wearerId:wearerIds?.[i]}];
    });
  }

  function paintVisibility(track) {
    const visibility=featureVisibility(track);
    if (track.noseOnBackground) visibility.noseOpacity=0;
    if (track.mouthCovered) visibility.mouthOpacity=0;
    return visibility;
  }

  function placementsAt(source,index) {
    return placementCache.get(source)?.[index] ?? null;
  }

  function scaleFeatures(face) {
    const sizes = {};
    for (const name of [...features,'cheeks']) {
      sizes[name] = (face.baseSizes?.[name] ?? 1)*(face.adjustments?.[name] ?? 1)*(face.adjustments?.all ?? 1);
    }
    if (face.hiddenFeatures) sizes.hiddenFeatures = face.hiddenFeatures;
    if (face.featureTransforms) sizes.featureTransforms = face.featureTransforms;
    return sizes;
  }

  // Fast zooms can look like a cut in fixed screen coordinates. Confirm
  // continuity only if the eye-line transform also explains motion across
  // the surrounding picture, including pixels well away from the face.
  function sameMovingShot(before, after, from, to, w, h, sx, sy) {
    const left = from.leftEye, next = to.leftEye;
    const x = (from.rightEye.x-left.x)*sx, y = (from.rightEye.y-left.y)*sy;
    const u = (to.rightEye.x-next.x)*sx, v = (to.rightEye.y-next.y)*sy;
    const denom = x*x+y*y;
    if (denom < 9) return false;
    const a = (u*x+v*y)/denom, b = (v*x-u*y)/denom;
    const scale = Math.hypot(a,b);
    if (scale < .55 || scale > 1.85 || a < .68*scale) return false;
    let plain = 0, aligned = 0, matches = 0, samples = 0;
    for (let row = 3; row < h-2; row += 5) for (let col = 3; col < w-2; col += 5) {
      const dx = col-left.x*sx, dy = row-left.y*sy;
      const tx = Math.round(next.x*sx + a*dx-b*dy), ty = Math.round(next.y*sy + b*dx+a*dy);
      if (tx < 1 || tx >= w-1 || ty < 1 || ty >= h-1) continue;
      const i = row*w+col;
      const error = Math.abs(before[i]-after[ty*w+tx]);
      plain += Math.abs(before[i]-after[i]);
      aligned += error;
      if (error <= 24) matches++;
      samples++;
    }
    return samples >= w*h/70 && matches >= samples*.66 && aligned < Math.min(27*samples,.72*plain);
  }

  function nearestSlot(anchors, tracks, hint) {
    let winner = -1, best = Infinity;
    tracks.forEach((track,slot) => {
      if (!track?.visible || !overlapsFace({anchors},track)) return;
      const distance = Math.max(1,span(anchors));
      const cost = Math.hypot(anchors.nose.x-track.anchors.nose.x,anchors.nose.y-track.anchors.nose.y)/distance +
        Math.abs(Math.log(Math.max(1,span(track.anchors))/distance)) - (slot === hint ? .2 : 0);
      if (cost < best) { winner = slot; best = cost; }
    });
    return winner;
  }

  // Express each correction in the wearer's own coordinate system. These four
  // points also give a stable scale when the two eyes nearly overlap in profile.
  function anchorShape(anchors) {
    const eye = {x:(anchors.leftEye.x+anchors.rightEye.x)/2,y:(anchors.leftEye.y+anchors.rightEye.y)/2};
    const dx = anchors.mouth.x-eye.x, dy = anchors.mouth.y-eye.y;
    const length = Math.max(1,Math.hypot(dx,dy));
    return features.flatMap(key => {
      const x = (anchors[key].x-eye.x)/length, y = (anchors[key].y-eye.y)/length;
      return [(x*dy-y*dx)/length,(x*dx+y*dy)/length];
    });
  }

  function poseSimilarity(a,b) {
    if (a.side !== b.side) return 0;
    let difference = 0;
    for (let i=0; i<a.shape.length; i++) difference += (a.shape[i]-b.shape[i])**2;
    return Math.max(0,1-Math.sqrt(difference)/.85);
  }

  // A hand-hidden feature describes this view. If it moves back into the
  // picture or a confident new measurement sees it, let the renderer use it.
  function hiddenInView(pin, target, anatomy, width, height) {
    const hidden=pin.edit.hiddenFeatures;
    if (!hidden || !Object.keys(hidden).length) return hidden;
    const origin=pin.edit.guideAnchors;
    const side=pin.person?.track.entranceFrame!=null || pin.person?.track.croppedEye || pin.edit.profile==null ? pin.person?.side ?? 0 :
      pin.edit.profile ? Math.sign((pin.edit.leftEyeOpacity||0)-(pin.edit.rightEyeOpacity||0)) : 0;
    const source={shape:anchorShape(origin),side};
    const view=target || {shape:anchorShape(anatomy),side:source.side};
    if (poseSimilarity(source,view)<.58) return {};
    // Sparse drawing detectors often report both eyes even in a three-quarter
    // view. The nose sliding back across the eye-to-mouth axis is a second cue.
    const noseAcross=features.indexOf('nose')*2;
    const yaw=source.shape[noseAcross], nextYaw=view.shape[noseAcross];
    const turnedBack=Math.abs(yaw)>.15 && Math.sign(yaw)*nextYaw<.06;
    const margin=(p,scale)=>Math.min(p.x,p.y,width-1-p.x,height-1-p.y)/Math.max(1,scale);
    const result={};
    for (const [key,off] of Object.entries(hidden)) {
      if (!off) continue;
      if (features.includes(key)) {
        if (turnedBack && (key==='leftEye' || key==='rightEye')) continue;
        const oldOpacity=pin.edit[key+'Opacity'] ?? pin.person?.track[key+'Opacity'];
        if (oldOpacity<=.35 && target?.track[key+'Opacity']>=.75) continue;
        if (margin(origin[key],span(origin))<.04 && margin(anatomy[key],span(anatomy))>.2) continue;
      }
      result[key]=true;
    }
    return result;
  }

  function transferAnchors(original,edited,tracked) {
    const center = a => features.reduce((m,k) => ({x:m.x+a[k].x/4,y:m.y+a[k].y/4}),{x:0,y:0});
    const from=center(original), to=center(tracked);
    let dot=0, cross=0, length=0;
    for (const k of features) {
      const x=original[k].x-from.x, y=original[k].y-from.y;
      const u=tracked[k].x-to.x, v=tracked[k].y-to.y;
      dot+=x*u+y*v; cross+=x*v-y*u; length+=x*x+y*y;
    }
    const a=length>1 ? dot/length : 1, b=length>1 ? cross/length : 0;
    return Object.fromEntries(features.map(k => {
      const dx=edited[k].x-original[k].x, dy=edited[k].y-original[k].y;
      return [k,{x:tracked[k].x+a*dx-b*dy,y:tracked[k].y+b*dx+a*dy}];
    }));
  }

  function sceneStamp(gray,w,h) {
    const stamp = new Uint8Array(96);
    for (let i=0; i<stamp.length; i++) {
      const x=Math.floor(((i%12)+.5)*w/12), y=Math.floor((Math.floor(i/12)+.5)*h/8);
      stamp[i]=gray[y*w+x];
    }
    return stamp;
  }

  function repeatedView(a,b) {
    let error=0, changed=0;
    for (let i=0; i<a.length; i++) {
      const delta=Math.abs(a[i]-b[i]); error+=delta;
      if (delta>28) changed++;
      if (error>9*a.length || changed>.14*a.length) return false;
    }
    return true;
  }

  // A tracker slot can be reused by a different person. A segment survives
  // only continuous, plausible motion, including geometrically verified zooms.
  function indexMoments(source,cache) {
    if (cache.moments) return cache.moments;
    const {images,width:w,height:h} = cache, sx=w/source.width, sy=h/source.height;
    const frames=[];
    function nearby(a,b) {
      const small=Math.min(span(a.anchors),span(b.anchors));
      return small*sx>=6 && Math.max(span(a.anchors),span(b.anchors))<=small*1.5 &&
        Math.hypot(a.anchors.nose.x-b.anchors.nose.x,a.anchors.nose.y-b.anchors.nose.y)<small*.75;
    }
    function textureFollows(a,b,from,to) {
      const flow=predict(a.anchors,from,to,w,h,sx,sy,a.track);
      return flow.support>=3 && nearby({anchors:flow.anchors},b) &&
        appearanceError(a.sample,appearance(flow.anchors,to,w,h,sx,sy))<.2;
    }
    let time=0, nextSegment=0;
    for (const [i,tracks] of cache.frames.entries()) {
      const gray=images[i], prior=frames[i-1], cut=sceneChanged(images[i-1],gray);
      const people=tracks.map((track,slot) => {
        if (!track.visible) return null;
        const anchors=track.anchors, prev=prior?.people[slot];
        const sample=appearance(anchors,gray,w,h,sx,sy);
        let continuous=false;
        if (prev) {
          const before=prev.anchors, distance=Math.max(1,span(before),span(anchors));
          const plausible=Math.min(span(before),span(anchors)) >= .48*distance &&
            Math.hypot(before.nose.x-anchors.nose.x,before.nose.y-anchors.nose.y) <= 1.1*distance;
          if (plausible) {
            if (cut) continuous=sameMovingShot(images[i-1],gray,before,anchors,w,h,sx,sy);
            else if (appearanceError(prev.sample,sample)<.7) continuous=true;
            else {
              // Both frames already have a face location. Search just two
              // pixels around its proposed features for corroborating texture.
              let supported=0;
              for (const k of features) {
                if (prev.track[k+'Opacity']===0 || track[k+'Opacity']===0) continue;
                const from={x:before[k].x*sx,y:before[k].y*sy};
                const to={x:anchors[k].x*sx,y:anchors[k].y*sy};
                if (patchMotion(images[i-1],gray,w,h,from,2,to) && ++supported===2) break;
              }
              continuous=supported>=2;
            }
          }
        }
        // At the crop edge most of the appearance grid can be outside the
        // image. A verified partial already matched this slot's measured eye
        // patches. The tracker clears its reference on cuts and replaces it
        // when it measures somebody else, even when it reuses the same slot.
        const matched=frames[track.matchedFrame]?.people[slot];
        const profileSide=track.profile ? Math.sign((track.leftEyeOpacity||0)-(track.rightEyeOpacity||0)) : 0;
        const side=track.croppedEye ? matched?.side ?? 0 : profileSide;
        const segment=matched?.segment ?? (continuous ? prev.segment : ++nextSegment);
        return {anchors,track,shape:anchorShape(anchors),sample,side,slot,segment};
      });
      // A detector may rotate a new face's first reading, then give its better
      // measurement a fresh slot. Compare the actual adjacent images in each
      // coordinate system. A crowded overlap or a cut must start a new identity.
      if (prior && !cut) {
        for (const person of people) {
          if (!person || person.track.matchedFrame!=null || prior.people.some(p=>p?.segment===person.segment)) continue;
          const peers=prior.people.filter(p=>p && nearby(p,person));
          if (peers.length!==1) continue;
          const prev=peers[0];
          if (people.some(p=>p && p!==person && (p.segment===prev.segment || nearby(p,prev)))) continue;
          if (textureFollows(prev,person,images[i-1],gray) || textureFollows(person,prev,gray,images[i-1])) {
            person.segment=prev.segment;
          }
        }
      }
      frames.push({time,people,cut,stamp:sceneStamp(gray,w,h)});
      time+=Math.max(1,cache.delays[i] || 100);
    }
    // Reverse matches point forward to the measured wearer that supplied
    // their fixed template. Its segment is known once indexing has finished.
    for (const frame of frames) for (const person of frame.people) {
      if (person?.track.entranceFrame!=null) {
        const seed=frames[person.track.entranceFrame]?.people[person.slot];
        if (!seed) continue;
        person.segment=seed.segment;
        person.side=seed.side; // Crossing the image border does not turn the head.
      }
    }
    cache.moments=frames;
    return frames;
  }

  // A recurring shot must agree on scene, face location and local texture.
  // A similar pose by itself could be someone else in the same tracker slot.
  function sameWearerInView(a,b,from,to) {
    const scale=Math.max(1,span(a.anchors));
    if (Math.hypot(a.anchors.nose.x-b.anchors.nose.x,a.anchors.nose.y-b.anchors.nose.y)>.6*scale ||
        Math.abs(Math.log(Math.max(1,span(b.anchors))/scale))>.32 ||
        appearanceError(a.sample,b.sample)>.13 || !repeatedView(from.stamp,to.stamp)) return false;
    return !to.people.some(person=>person && person!==b && appearanceError(a.sample,person.sample)<.19) &&
      !from.people.some(person=>person && person!==a && appearanceError(person.sample,b.sample)<.19);
  }

  // A hard global change can leave one side of a shot alone. Match both the
  // face and its immediate surroundings before joining adjacent segments.
  function sameLocalWearer(a,b,before,after,w,h,sx,sy) {
    const from=a.anchors, to=b.anchors, size=span(from);
    const error=appearanceError(a.sample,b.sample);
    if (size*sx<7 || error>.18 ||
        features.some(key=>Math.hypot(from[key].x-to[key].x,from[key].y-to[key].y)>.18*size)) return false;
    // Separate GIF palettes can shift grays slightly even where the face
    // stayed put. Require stronger texture agreement to allow that variation.
    const strong=error<=.10;
    const centerX=(from.leftEye.x+from.rightEye.x)*sx/2, centerY=(from.leftEye.y+from.rightEye.y)*sy/2;
    const dx=(to.nose.x-from.nose.x)*sx, dy=(to.nose.y-from.nose.y)*sy;
    for (const [u,v] of [[0,0],[dx,dy]]) {
      let inner=0, outer=0, innerMatch=0, outerMatch=0;
      for (let row=-4;row<=8;row++) for (let col=-6;col<=6;col++) {
        const x=Math.round(centerX+col*.20*size*sx), y=Math.round(centerY+row*.20*size*sy);
        const tx=Math.round(x+u), ty=Math.round(y+v);
        if (Math.min(x,tx,y,ty)<0 || Math.max(x,tx)>=w || Math.max(y,ty)>=h) continue;
        const matches=Math.abs(before[y*w+x]-after[ty*w+tx])<=17;
        if (Math.abs(col)>=4 || row<=-3 || row>=7) {
          outer++; outerMatch+=Number(matches);
        } else {
          inner++; innerMatch+=Number(matches);
        }
      }
      if (inner>=25 && outer>=35 && innerMatch>=(strong?.85:.90)*inner && outerMatch>=(strong?.80:.89)*outer) return true;
    }
    return false;
  }

  function indexWearers(source,cache) {
    if (cache.wearers) return cache.wearers;
    const moments=indexMoments(source,cache), segments=new Map();
    const {images,width:w,height:h}=cache, sx=w/source.width, sy=h/source.height;
    const fitFrame=source.fitFrameIndex ?? 0;
    for (const [frameIndex,frame] of moments.entries()) for (const person of frame.people) {
      if (!person) continue;
      const observation={person,frameIndex};
      const segment=segments.get(person.segment) || {first:observation,best:observation,score:-1};
      segment.last=observation;
      const visibility=paintVisibility(person.track);
      const score=25*features.filter(key=>visibility[key+'Opacity']>0).length +
        (person.track.measured ? 12 : 0) + Math.min(30,span(person.anchors)*.25);
      if (score>segment.score) { segment.best=observation; segment.score=score; }
      if (frameIndex===fitFrame && person.slot<cache.subjects.length) segment.subjectIndex=person.slot;
      segments.set(person.segment,segment);
    }

    const groups=[], registered=new Set();
    for (const [key,segment] of segments) {
      const {person,frameIndex}=segment.first;
      // Keep identity matching bounded even if a detector produces hundreds of
      // unrelated, one-frame fits. Previous registered wearers remain eligible.
      const candidates=[...new Set([...groups.slice(-32),...registered])].filter(({subjectIndex,last})=>last.frameIndex<frameIndex &&
        (subjectIndex==null || segment.subjectIndex==null || subjectIndex===segment.subjectIndex));
      const matches=candidates.filter(group=>[group.last,group.best].some(observation=>
        sameWearerInView(observation.person,person,moments[observation.frameIndex],moments[frameIndex])) ||
        group.last.frameIndex===frameIndex-1 &&
        sameLocalWearer(group.last.person,person,images[frameIndex-1],images[frameIndex],w,h,sx,sy));
      const known=matches.length===1 ? matches[0] : null;
      if (known) {
        known.last=segment.last;
        known.subjectIndex??=segment.subjectIndex;
        if (segment.score>known.score) { known.best=segment.best; known.score=segment.score; }
        known.segments.push(key);
        if (known.subjectIndex!=null) registered.add(known);
      } else {
        const group={...segment,segments:[key]};
        groups.push(group);
        if (group.subjectIndex!=null) registered.add(group);
      }
    }
    const idsBySegment=new Map();
    const list=groups.map(group=>{
      const {subjectIndex}=group;
      const first=group.first;
      const id=subjectIndex==null ? 'track:'+first.frameIndex+':'+first.person.slot : 'subject:'+subjectIndex;
      for (const segment of group.segments) idsBySegment.set(segment,id);
      const {person,frameIndex}=group.best;
      return {id,frameIndex,subjectIndex,slot:person.slot,anchors:person.anchors,...paintVisibility(person.track)};
    });
    const ids=moments.map(frame=>frame.people.map(person=>person && idsBySegment.get(person.segment)));
    return cache.wearers={list,ids};
  }

  // The MP4 export samples the clip twice as often as the editor. Its detector
  // may allocate different temporary slots. Translate only identities with a
  // unique, corroborated match on the editor timeline.
  function exportWearerIds(source,cache,wearerSource,wearerCache) {
    const own=indexWearers(source,cache);
    const editor=indexWearers(wearerSource,wearerCache);
    const editorMoments=indexMoments(wearerSource,wearerCache);
    const votes=new Map();
    for (const [i,frame] of indexMoments(source,cache).entries()) {
      const index=Math.min(editorMoments.length-1,Math.floor((i+.5)*editorMoments.length/cache.frames.length));
      for (const person of frame.people) {
        if (!person) continue;
        const matches=editorMoments[index].people.filter(peer=>peer && overlapsFace(person,peer) &&
          appearanceError(person.sample,peer.sample)<.24);
        if (matches.length!==1 || frame.people.some(other=>other && other!==person && overlapsFace(other,matches[0]))) continue;
        const id=own.ids[i][person.slot], match=editor.ids[index][matches[0].slot];
        const tally=votes.get(id) || new Map();
        tally.set(match,(tally.get(match) || 0)+1);
        votes.set(id,tally);
      }
    }
    const linked=new Map();
    for (const [id,tally] of votes) {
      const [[match,count],second]=[...tally].sort((a,b)=>b[1]-a[1]);
      if (count>=2 && (!second || count>=second[1]*3)) linked.set(id,match);
    }
    return own.ids.map(frame=>frame.map(id=>id?.startsWith('subject:') ? id : linked.get(id)));
  }

  async function planPlacements(source,cache,edits,signal) {
    if (cache.editPlan?.edits === edits) return cache.editPlan.frames;
    const moments=indexMoments(source,cache);
    const picks=moments.map(()=>[]);
    const {images,width:w,height:h}=cache, sx=w/source.width, sy=h/source.height;
    const pins = [];
    for (const edit of edits) {
      const at=moments[edit.frameIndex];
      if (!at || !edit.anchors || !edit.guideAnchors) continue;
      const slot=nearestSlot(edit.guideAnchors,cache.frames[edit.frameIndex],edit.slot ?? edit.subjectIndex);
      const person=at.people[slot];
      pins.push({edit,slot,at,person,basis:person?.anchors || edit.guideAnchors});
    }

    // Retain at most two examples per wearer per target frame. Relative time
    // determines their interpolation, and a much more similar pose can beat
    // a nearer example from the same side of the timeline.
    function consider(index,pin,slot,anatomy,similarity) {
      if (!pin.edit.removed && similarity<=.05) return;
      const items=picks[index];
      let pick=items.find(p=>slot>=0 ? p.slot===slot : p.slot<0 && overlapsFace({anchors:p.anatomy},{anchors:anatomy}));
      if (!pick) { pick={slot,anatomy}; items.push(pick); }
      if (pin.edit.removed) {
        const time=moments[index].time;
        if (!pick.removal || Math.abs(pin.at.time-time)<Math.abs(pick.removal.at.time-time)) pick.removal=pin;
        return;
      }
      if (pin.edit.frameIndex===index) {
        pick.exact=pin;
        return;
      }
      const side=index>pin.edit.frameIndex ? 'before' : 'after';
      const weight=similarity**3/Math.max(1,Math.abs(moments[index].time-pin.at.time));
      if (!pick[side] || weight>pick[side].weight) pick[side]={pin,weight};
    }

    function recurring(pin,frame,target) {
      return sameWearerInView(pin.person,target,pin.at,frame);
    }

    // A pin without a detector track still has four texture patches. Follow
    // them in both directions while they agree. A recurring composition must
    // match the pin itself before a disconnected stretch can be reached.
    function carryAdded(pin) {
      const origin=pin.edit.frameIndex;
      const seedAppearance=appearance(pin.basis,images[origin],w,h,sx,sy);
      const view={shape:anchorShape(pin.basis),
        side:pin.edit.profile ? Math.sign((pin.edit.leftEyeOpacity||0)-(pin.edit.rightEyeOpacity||0)) : 0};
      consider(origin,pin,-1,pin.basis,1);
      for (const step of [-1,1]) {
        let anchors=pin.basis, slot=-1;
        for (let i=origin+step; i>=0 && i<moments.length; i+=step) {
          const previous=i-step, frame=moments[i], prior=moments[previous];
          const next=frame.people[slot];
          if (anchors && next && next.segment===prior.people[slot]?.segment) {
            anchors=next.anchors;
          } else {
            const cut=step>0 ? frame.cut : prior.cut;
            const returning=!anchors || cut;
            if (returning && !repeatedView(pin.at.stamp,frame.stamp)) { anchors=null; slot=-1; continue; }
            const base=returning ? pin.basis : anchors;
            const movement=predict(base,images[returning ? origin : previous],images[i],w,h,sx,sy,pin.edit);
            if (!movement.matched || (returning && (movement.support<3 ||
                appearanceError(seedAppearance,appearance(movement.anchors,images[i],w,h,sx,sy))>.13))) {
              anchors=null; slot=-1; continue;
            }
            slot=nearestSlot(movement.anchors,cache.frames[i],pin.edit.subjectIndex);
            anchors=frame.people[slot]?.anchors || movement.anchors;
          }
          const detected=frame.people[slot];
          consider(i,pin,slot,anchors,detected ? poseSimilarity(view,detected) : 1);
        }
      }
    }
    let sliceStart=Date.now();
    for (const pin of pins) {
      if (Date.now()-sliceStart>18 && typeof setTimeout==='function') {
        await new Promise(resolve=>setTimeout(resolve,0));
        signal.throwIfAborted();
        sliceStart=Date.now();
      }
      if (!pin.person) { carryAdded(pin); continue; }
      // One unambiguous reappearance establishes the association with that
      // continuous track. Checking the composition on every subsequent frame
      // would make corrections flicker as the camera or the person moves.
      const segments=new Set([pin.person.segment]);
      for (const frame of moments) {
        if (frame.people[pin.slot]?.segment===pin.person.segment) continue;
        for (const target of frame.people) {
          if (target && !segments.has(target.segment) && recurring(pin,frame,target)) segments.add(target.segment);
        }
      }
      for (const [i,frame] of moments.entries()) {
        for (const target of frame.people) {
          if (target && segments.has(target.segment)) {
            consider(i,pin,target.slot,target.anchors,poseSimilarity(pin.person,target));
          }
        }
      }
    }

    const blend=(a,b,t)=>a+(b-a)*t;
    function settings(a={},b={},t) {
      const result={};
      for (const k of new Set([...Object.keys(a),...Object.keys(b)])) result[k]=blend(a[k]??1,b[k]??1,t);
      return result;
    }
    function blendedFeatureTransforms(a, b, t) {
      if (!t || (!a && !b)) return a;
      const result = {};
      for (const key of features) {
        const first = a?.[key], last = b?.[key];
        if (!first && !last) continue;
        const start = first?.rotation ?? 0;
        const turn = (((last?.rotation ?? 0) - start + 540) % 360) - 180;
        const angle = start + t * turn;
        result[key] = {rotation:angle > 180 ? angle-360 : angle < -180 ? angle+360 : angle,
          skew:blend(first?.skew ?? 0, last?.skew ?? 0, t)};
      }
      return result;
    }
    const frames=picks.map((items,index)=>items.map(({removal,exact,before,after,slot,anatomy})=>{
      if (removal) {
        const onPin=removal.edit.frameIndex===index;
        const guide=onPin ? removal.edit.guideAnchors : anatomy;
        return {edit:removal.edit,exact:onPin,slot,anatomy:guide,basis:guide,shadowedEditId:exact?.edit.editId,
          subjectIndex:slot>=0 && slot<cache.subjects.length ? slot : removal.edit.subjectIndex};
      }
      const left=(exact || before?.pin || after.pin), right=after?.pin;
      let edit=left.edit;
      if (!exact) {
        const t=before && after ? after.weight/(before.weight+after.weight) : 0;
        const other=t>0 ? right.edit : edit;
        const first=transferAnchors(left.basis,edit.anchors,anatomy);
        const last=t>0 ? transferAnchors(right.basis,other.anchors,anatomy) : first;
        const anchors=Object.fromEntries(features.map(k=>[k,{x:blend(first[k].x,last[k].x,t),y:blend(first[k].y,last[k].y,t)}]));
        const rotation=edit.rotation || 0, turn=(((other.rotation||0)-rotation+540)%360)-180;
        const nearest=t>.5 ? right : left;
        edit={...nearest.edit,editId:undefined,guideAnchors:anatomy,anchors,
          hiddenFeatures:hiddenInView(nearest,moments[index].people[slot],anatomy,source.width,source.height),
          adjustments:settings(edit.adjustments,other.adjustments,t),baseSizes:settings(edit.baseSizes,other.baseSizes,t),
          featureTransforms:blendedFeatureTransforms(edit.featureTransforms,other.featureTransforms,t),
          rotation:rotation+t*turn};
      }
      // Keep the original editor coordinate system on the saved frame, even
      // when an independent video pass measures a slightly different face.
      const guide=exact ? edit.guideAnchors : anatomy;
      return {edit:{...edit,sizes:scaleFeatures(edit)},exact:Boolean(exact),slot,anatomy:guide,basis:guide,
        subjectIndex:slot>=0 && slot<cache.subjects.length ? slot : edit.subjectIndex};
    }));
    cache.editPlan={edits,frames};
    return frames;
  }

  // Move a neighboring landmark into this frame using the pixels around the
  // feature. The eye line predicts the local scale and roll of its neighbors.
  // Require independent patches to agree before using their displacement.
  function measuredFeatureOffset(before, after, key, previous, current, w, h, sx, sy, searchRatio=.28, minVotes=2) {
    const from=previous.anchors, to=current.anchors;
    const a=from[key], b=to[key];
    const ax=from.rightEye.x-from.leftEye.x, ay=from.rightEye.y-from.leftEye.y;
    const bx=to.rightEye.x-to.leftEye.x, by=to.rightEye.y-to.leftEye.y;
    const search=Math.min(14,Math.max(3,Math.ceil(Math.hypot(bx*sx,by*sy)*searchRatio)));
    const votes=[];
    for (const [u,v] of [[0,0],[-.20,-.09],[.20,.09],[-.12,.20],[.12,-.20]]) {
      const p={x:(a.x+u*ax-v*ay)*sx,y:(a.y+u*ay+v*ax)*sy};
      const q={x:(b.x+u*bx-v*by)*sx,y:(b.y+u*by+v*bx)*sy};
      const match=patchMotion(before,after,w,h,p,search,q);
      if (!match || match.error>Math.min(14,4+.12*match.contrast)) continue;
      votes.push({x:match.x+p.x-q.x,y:match.y+p.y-q.y,p});
    }
    let best=[];
    for (const vote of votes) {
      const group=votes.filter(peer=>Math.hypot(vote.x-peer.x,vote.y-peer.y)<1.6);
      if (group.length>best.length && group.some(peer=>Math.hypot(peer.p.x-vote.p.x,peer.p.y-vote.p.y)>3.5)) best=group;
    }
    if (best.length<minVotes) return null;
    return {x:best.reduce((sum,k)=>sum+k.x,0)/best.length/sx,y:best.reduce((sum,k)=>sum+k.y,0)/best.length/sy};
  }

  function reliableMean(values) {
    // Ignore one extreme (including a mistaken current measurement) when
    // enough independently verified frames can establish this feature.
    const sorted=values.sort((a,b)=>a-b);
    const center=sorted.length>=4 ? sorted.slice(1,-1) : sorted;
    return center.reduce((sum,value)=>sum+value,0)/center.length;
  }

  // A brief profile dropout can come from the old nose patch falling out
  // of date while the eye and mouth still track. Require both nearby nose
  // measurements to reach the current pixels independently.
  function recoverProfileNose(cache,frames,cuts,i,slot,target,sx,sy) {
    if (!target.partial || !target.profile || !target.shape?.data || target.noseOpacity ||
        target.noseOnBackground || !target.mouthOpacity || target.inkEyes || target.inkLips ||
        cache.subjects[slot]?.manuallyPlaced) return;
    const {images,width:w,height:h}=cache;
    const eye=target.leftEyeOpacity ? 'leftEye' : 'rightEye';
    const anchors=target.anchors;
    const support=[];
    for (const direction of [-1,1]) {
      for (let step=1;step<=3;step++) {
        const index=i+direction*step, peer=frames[index]?.[slot];
        if (!images[index] || cuts[Math.max(index,index-direction)] || !peer?.visible ||
            !peer.partial || !peer.profile || peer.matchedFrame!==target.matchedFrame ||
            peer.noseOnBackground || !peer.mouthOpacity ||
            peer.leftEyeOpacity!==target.leftEyeOpacity || peer.rightEyeOpacity!==target.rightEyeOpacity) return;
        if (!peer.noseOpacity) continue;
        const shift=measuredFeatureOffset(images[index],images[i],'nose',peer,target,w,h,sx,sy,.34);
        if (!shift) return;
        support.push({index,x:anchors.nose.x+shift.x,y:anchors.nose.y+shift.y,
          opacity:peer.noseOpacity});
        break;
      }
    }
    const [before,after]=support;
    if (!after || after.index-before.index>4 ||
        cache.delays.slice(before.index,after.index).reduce((ms,delay)=>ms+delay,0)>420 ||
        Math.hypot(before.x-after.x,before.y-after.y)>.14*target.profileSpan) return;
    const nose={x:(before.x+after.x)/2,y:(before.y+after.y)/2};
    if (noseOverBackground(images[i],w,h,sx,sy,nose,anchors[eye],anchors.mouth,target.profileSpan)) return;
    return {nose,noseOpacity:Math.min(before.opacity,after.opacity)};
  }

  // A redetected ink face can jitter on alternating pupil or nostril strokes.
  // Average only landmarks that can be carried onto this image by its own
  // texture. A true pan, rotation or expression is applied before averaging.
  async function steadyMeasuredLandmarks(source, cache, signal, entrances) {
    const {images,frames,width:w,height:h}=cache, sx=w/source.width,sy=h/source.height;
    const measured=t=>t?.visible && !t.partial && (t.sparse || t.shape?.sparse) && !t.profile && t.inkEyes?.every(Boolean) &&
      t.inkEyes.length===2 && span(t.anchors)*sx>=12;
    const cuts=images.map((image,i)=>sceneChanged(images[i-1],image));
    const original=frames.map(row=>row.slice());
    // If another visible face could occupy the same patch, keep the current
    // observation. Neighbor frames are evidence for this particular wearer.
    const ambiguous=(row,slot,track)=>row.some((other,k)=>k!==slot && other?.visible && overlapsFace(other,track));
    let sliceStart=Date.now();
    for (let i=0;i<frames.length;i++) for (const [slot,target] of original[i].entries()) {
      if (Date.now()-sliceStart>18 && typeof setTimeout==='function') {
        await new Promise(resolve=>setTimeout(resolve,0));
        signal.throwIfAborted();
        sliceStart=Date.now();
      }
      if (i===(source.fitFrameIndex ?? 0) || !target?.visible || ambiguous(original[i],slot,target)) continue;
      const prev=original[i-1]?.[slot], next=original[i+1]?.[slot];
      // A held nose should not flash on for one frame while its projection and
      // both adjacent frames still place it on the background.
      if (target.partial && target.noseOpacity && !target.noseOnBackground && !cuts[i] && !cuts[i+1] &&
          prev?.noseOnBackground && next?.noseOnBackground &&
          [prev,next].every(peer=>peer.matchedFrame===target.matchedFrame &&
            Math.hypot(peer.anchors.nose.x-target.anchors.nose.x,peer.anchors.nose.y-target.anchors.nose.y)<
              .12*target.profileSpan)) {
        frames[i][slot]={...target,noseOnBackground:true};
      }
      // If a turned mouth changed expression too quickly for the preceding
      // mesh, its next measured profile can independently confirm the lip.
      if (target.partial && target.profile && target.shape?.data && target.noseOpacity &&
          !target.mouthOpacity && !target.inkLips && !target.inkEyes) {
        for (let j=i+1;j<Math.min(i+7,original.length);j++) {
          const next=original[j][slot];
          if (cuts[j] || !next?.visible || !next.profile || ambiguous(original[j],slot,next) ||
              next.leftEyeOpacity!==target.leftEyeOpacity) break;
          if (!next.data || !next.mouthOpacity) continue;
          const ref={...next,shape:next,index:j,gray:images[j]};
          const fit=followProfileMesh(ref,target.anchors,images[i],w,h,sx,sy);
          const eye=target.leftEyeOpacity ? 'leftEye' : 'rightEye';
          if (fit?.mouthOpacity && [eye,'nose'].every(k=>Math.hypot(fit.anchors[k].x-target.anchors[k].x,
              fit.anchors[k].y-target.anchors[k].y)<.25*ref.profileSpan)) {
            frames[i][slot]={...frames[i][slot],anchors:{...target.anchors,mouth:fit.anchors.mouth},mouthOpacity:1};
            break;
          }
        }
      }
      // A one-frame change from a real mesh to a generic fit can change the
      // lip stencil as well as the anchor locations. Use the earlier mesh
      // only when both neighboring measurements independently align every
      // feature onto this frame. Never bridge a cut or an occluded feature.
      if (target.measured && target.sparse && !target.profile && !target.inkLips && !target.inkEyes &&
        prev?.data && next?.data && prev.swapped===next.swapped && !cuts[i] && !cuts[i+1] &&
        [prev,target,next].every(t=>features.every(k=>t[k+'Opacity']>.75)) &&
        overlapsFace(prev,target) && overlapsFace(target,next) &&
        !ambiguous(original[i-1],slot,prev) && !ambiguous(original[i+1],slot,next)) {
        const anchors={};
        for (const key of features) {
          const a=measuredFeatureOffset(images[i-1],images[i],key,prev,target,w,h,sx,sy,.35);
          const b=measuredFeatureOffset(images[i+1],images[i],key,next,target,w,h,sx,sy,.35);
          if (!a || !b || Math.hypot(a.x-b.x,a.y-b.y)>span(target.anchors)*.13) break;
          anchors[key]={x:target.anchors[key].x+(a.x+b.x)/2,y:target.anchors[key].y+(a.y+b.y)/2};
        }
        if (anchors.mouth) frames[i][slot]={...target,anchors,shape:prev};
      }
      const recoveredNose=recoverProfileNose(cache,original,cuts,i,slot,target,sx,sy);
      if (recoveredNose) frames[i][slot]={...frames[i][slot],anchors:{...frames[i][slot].anchors,nose:recoveredNose.nose},
        noseOpacity:recoveredNose.noseOpacity};
      if (!measured(target)) continue;
      const shifts={leftEye:[],rightEye:[],nose:[]};
      for (const dir of [-1,1]) for (let step=1;step<=4;step++) {
        const j=i+dir*step, prior=original[j]?.[slot];
        if (!measured(prior) || cuts[Math.max(j,j-dir)] || !overlapsFace(target,prior) || ambiguous(original[j],slot,prior) ||
          (prior.noseOpacity===0)!==(target.noseOpacity===0)) break;
        const ratio=span(prior.anchors)/span(target.anchors);
        if (ratio<.75 || ratio>1.33) break;
        for (const key of Object.keys(shifts)) {
          if (target[key+'Opacity']===0 || prior[key+'Opacity']===0) continue;
          const offset=measuredFeatureOffset(images[j],images[i],key,prior,target,w,h,sx,sy);
          if (!offset) continue;
          if (key!=='nose' && target.noseOpacity===0 && target.mouthOpacity===0) {
            // Quantization can change the fitted height of a large pupil by
            // several pixels and clip the painted tear differently each time.
            // Compare aperture in eye-span units so real zoom is retained.
            // A closing lid or an oblique change gets its own current mask.
            const i=key==='leftEye' ? 0 : 1, a=target.inkEyes[i], b=prior.inkEyes[i];
            if (Math.abs(Math.log(a.rx/b.rx))<.20 && Math.abs(Math.log(a.ry/b.ry))<.20) offset.pupil=b;
          }
          shifts[key].push(offset);
        }
      }
      const anchors={...target.anchors};
      for (const [key,offsets] of Object.entries(shifts)) {
        if (!offsets.length) continue;
        const correction=dimension=>reliableMean(offsets.map(delta=>delta[dimension]).concat(0));
        anchors[key]={x:anchors[key].x+correction('x'),y:anchors[key].y+correction('y')};
      }
      if (Object.keys(shifts).every(key=>anchors[key]===target.anchors[key])) continue;
      const old=target.anchors, oldSpan=span(old), newSpan=span(anchors);
      // Adjusting the brows must preserve the measured outline on the mouth.
      const inkLips=lipAxes(target.inkLips,old,anchors);
      const inkEyes=target.inkEyes.map((p,i)=>{
        const matched=shifts[i===0 ? 'leftEye' : 'rightEye'].filter(vote=>vote.pupil);
        const radius=k=>reliableMean(matched.map(vote=>vote.pupil[k]).concat(p[k]))*oldSpan/newSpan;
        return {rx:radius('rx'),ry:radius('ry')};
      });
      frames[i][slot]={...target,anchors,inkEyes,inkLips};
    }
    // A cropped cartoon can switch between several nose estimates as more
    // of its snout appears. Keep the first established nose only as long as
    // three independent patches around that exact landmark still travel
    // with the measured eye pair. A cut, overlap or change of pose ends it.
    const snoutVisible=t=>t?.visible && !t.profile && t.noseOpacity>.75 &&
      t.leftEyeOpacity>.75 && t.rightEyeOpacity>.75 && t.inkEyes?.length===2 &&
      t.inkEyes.every(Boolean) && span(t.anchors)*sx>=12;
    for (const {at,slot} of entrances) {
      const seed=frames[at][slot];
      if (!snoutVisible(seed) || ambiguous(frames[at],slot,seed)) continue;
      const a=seed.anchors, ax=a.rightEye.x-a.leftEye.x, ay=a.rightEye.y-a.leftEye.y;
      const length=ax*ax+ay*ay, dx=a.nose.x-a.leftEye.x, dy=a.nose.y-a.leftEye.y;
      for (const dir of [-1,1]) for (let i=at+dir;i>=0 && i<frames.length;i+=dir) {
        const t=frames[i][slot];
        if (!snoutVisible(t) || cuts[Math.max(i,i-dir)] ||
            i===(source.fitFrameIndex ?? 0) || ambiguous(frames[i],slot,t) ||
            !overlapsFace(t,frames[i-dir][slot])) break;
        const b=t.anchors, bx=b.rightEye.x-b.leftEye.x, by=b.rightEye.y-b.leftEye.y;
        const cos=(ax*bx+ay*by)/length, sin=(ax*by-ay*bx)/length;
        const scale=Math.hypot(cos,sin);
        if (scale<.8 || scale>1.25 || cos<.90*scale) break;
        const projected={x:b.leftEye.x+cos*dx-sin*dy,y:b.leftEye.y+sin*dx+cos*dy};
        if (Math.hypot(projected.x-b.nose.x,projected.y-b.nose.y)>.4*span(b)) break;
        const offset=measuredFeatureOffset(images[at],images[i],'nose',seed,{anchors:{...b,nose:projected}},w,h,sx,sy,.10,3);
        if (!offset || Math.hypot(offset.x,offset.y)>.13*span(b)) break;
        const nose={x:projected.x+offset.x,y:projected.y+offset.y};
        frames[i][slot]={...t,anchors:{...b,nose}};
        if (Date.now()-sliceStart>18 && typeof setTimeout==='function') {
          await new Promise(resolve=>setTimeout(resolve,0));
          signal.throwIfAborted();
          sliceStart=Date.now();
        }
      }
    }
  }

  // A person turning into view may show a readable profile before the
  // detector finds its first fit. Backfill only the same, continuous reveal.
  function recoverRevealedProfiles(source,cache) {
    const index=source.fitFrameIndex, {frames,images,width:w,height:h}=cache;
    if (!index || !frames[index+1]) return;
    const sx=w/source.width, sy=h/source.height;
    for (const [slot,subject] of cache.subjects.entries()) {
      const seed=frames[index][slot], verified=frames[index+1][slot];
      if (!subject.geometry?.mesh || subject.manuallyPlaced || !seed?.profile || !verified?.visible ||
          !verified.profile || verified.leftEyeOpacity!==seed.leftEyeOpacity ||
          sceneChanged(images[index],images[index+1])) continue;
      const shape=packMesh({...subject.geometry,...featureVisibility(seed),anchors:seed.anchors});
      const ref={...seed,shape,gray:images[index],index};
      // Verify this template in a later frame before trusting it in reverse.
      const next=followProfileMesh(ref,verified.anchors,images[index+1],w,h,sx,sy);
      if (!next?.noseOpacity || !next.mouthOpacity) continue;
      let previous=seed, duration=0;
      for (let i=index-1;i>=Math.max(0,index-7);i--) {
        duration+=cache.delays[i] || 100;
        if (duration>780 || frames[i][slot]?.visible || sceneChanged(images[i+1],images[i])) break;
        const prediction=predict(previous.anchors,images[i+1],images[i],w,h,sx,sy,previous);
        const fit=followProfileMesh(ref,prediction.anchors,images[i],w,h,sx,sy);
        if (!fit?.noseOpacity || !fit.mouthOpacity ||
            frames[i].some(other=>other.visible && overlapsFace(other,fit))) break;
        frames[i][slot]=fit;
        previous=fit;
      }
    }
  }

  function eyePatchSample(image,w,x,y) {
    const left=Math.floor(x), top=Math.floor(y), fx=x-left, fy=y-top;
    const k=top*w+left;
    return (image[k]*(1-fx)+image[k+1]*fx)*(1-fy)+(image[k+w]*(1-fx)+image[k+w+1]*fx)*fy;
  }

  // A fast turn can compress the eye patch before the detector sees a face.
  // Compare its local contrast with a few narrowed and tilted versions of the
  // clear eye. A plausible position alone can land on an ear or the hairline.
  function matchRevealingEye(before,after,w,h,origin,expected,axis,side) {
    const {x:ax,y:ay}=axis, size=Math.hypot(ax,ay), ux=ax/size, uy=ay/size;
    const padding=Math.ceil(size*.62)+1;
    if (Math.min(origin.x,origin.y,w-1-origin.x,h-1-origin.y)<padding) return;
    const samples=[];
    for (let y=-4;y<=4;y++) for (let x=-5;x<=5;x++) {
      const u=x*.09*size,v=y*.09*size;
      const value=eyePatchSample(after,w,origin.x+u*ux-v*uy,origin.y+u*uy+v*ux);
      const weight=1-.35*(x*x/25+y*y/16);
      samples.push({u,v,value,weight});
    }
    const mass=samples.reduce((sum,p)=>sum+p.weight,0);
    const mean=samples.reduce((sum,p)=>sum+p.value*p.weight,0)/mass;
    const contrast2=samples.reduce((sum,p)=>sum+(p.value-mean)**2*p.weight,0)/mass;
    if (contrast2<100) return;
    const limit=Math.min(36,Math.ceil(.53*size)), step=Math.max(1,Math.round(size/28));
    const readings=[];
    for (const compression of [.38,.52,.68]) for (const height of [.90,1.15]) for (const tilt of [-.20,0,.20]) {
      const angle=Math.atan2(uy,ux)+tilt, cos=Math.cos(angle), sin=Math.sin(angle);
      const stencil=samples.map(({u,v,value,weight})=>({x:u*compression*cos-v*height*sin,y:u*compression*sin+v*height*cos,
        weight, template:(value-mean)*weight}));
      for (let y=Math.round(expected.y)-limit;y<=expected.y+limit;y+=step) {
        for (let x=Math.round(expected.x)-limit;x<=expected.x+limit;x+=step) {
          if (Math.min(x,y,w-1-x,h-1-y)<padding) continue;
          const along=side*((x-origin.x)*ux+(y-origin.y)*uy);
          const across=-(x-expected.x)*uy+(y-expected.y)*ux;
          if (along<.80*size || Math.abs(across)>.35*size) continue;
          let sum=0, square=0, covariance=0;
          for (const p of stencil) {
            const n=eyePatchSample(before,w,x+p.x,y+p.y);
            sum+=n*p.weight;
            square+=n*n*p.weight;
            covariance+=p.template*n;
          }
          const local=sum/mass, variance=square/mass-local*local, brightness=Math.abs(local-mean);
          if (brightness>30 || variance<.3*contrast2 || variance>2.65*contrast2) continue;
          const similarity=covariance/(mass*Math.sqrt(contrast2*variance));
          if (similarity<.73) continue;
          // A thin line can match the lid itself but may continue sideways as
          // a glasses arm. Prefer a darker center bounded on both sides.
          const band=offset=>[-.02,.045,.11].reduce((n,v)=>n+eyePatchSample(before,w,
            x+size*(offset*cos-v*sin),y+size*(offset*sin+v*cos)),0)/3;
          const core=Math.min(band(-.19),band(.19))-band(0);
          if (similarity<.80 && core<.35*Math.sqrt(contrast2)) continue;
          const score=similarity-.0016*brightness-.045*Math.hypot(x-expected.x,y-expected.y)/size+
            .0022*Math.max(0,Math.min(40,core));
          if (score>=.75) readings.push({x,y,tilt,compression,score});
        }
      }
    }
    readings.sort((a,b)=>b.score-a.score);
    const best=readings[0];
    if (best && !readings.some(p=>best.score-p.score<.028 && Math.hypot(best.x-p.x,best.y-p.y)>.65*size)) return best;
  }

  // Recover only the frame directly before a clear face. The next clear
  // reading confirms turn direction and places an upper bound on the search.
  function recoverFastTurnEyes(source,cache,signal) {
    const {frames,images,width:w,height:h,delays}=cache, sx=w/source.width, sy=h/source.height;
    function yaw(a) {
      const {leftEye:l,rightEye:r,nose:n}=a, dx=r.x-l.x,dy=r.y-l.y;
      return ((n.x-l.x)*dx+(n.y-l.y)*dy)/(dx*dx+dy*dy)-.5;
    }
    for (let i=1;i<frames.length-1;i++) {
      signal.throwIfAborted();
      if (i-1===source.fitFrameIndex || delays[i-1]>160 || delays[i]>160 ||
          sceneChanged(images[i-1],images[i]) || sceneChanged(images[i],images[i+1])) continue;
      for (const [slot,first] of frames[i].entries()) {
        const next=frames[i+1][slot];
        if (frames[i-1][slot]?.visible || cache.subjects[slot]?.manuallyPlaced ||
            !first?.measured || !first.data || first.profile || !next?.measured || !next.data || next.profile) continue;
        const a=first.anchors,b=next.anchors, size=span(a), opening=yaw(a), side=Math.sign(opening);
        if (size*sx<14 || Math.abs(opening)<.20 || side*(opening-yaw(b))<.055) continue;
        const eye=side>0 ? 'leftEye' : 'rightEye', other=side>0 ? 'rightEye' : 'leftEye';
        if (!first[eye+'Opacity'] || !next[eye+'Opacity']) continue;
        const axis={x:(a.rightEye.x-a.leftEye.x)*sx,y:(a.rightEye.y-a.leftEye.y)*sy};
        const origin={x:a[eye].x*sx,y:a[eye].y*sy};
        const dx=(a[eye].x-b[eye].x)*sx,dy=(a[eye].y-b[eye].y)*sy;
        const along=side*(dx*axis.x+dy*axis.y)/(axis.x**2+axis.y**2);
        const across=(dy*axis.x-dx*axis.y)/(axis.x**2+axis.y**2);
        if (along<.4 || along>1.3 || Math.abs(across)>.36 || side*(a[other].x-b[other].x)<.2*size) continue;
        const expected={x:origin.x+1.7*dx,y:origin.y+1.7*dy};
        const fit=matchRevealingEye(images[i-1],images[i],w,h,origin,expected,axis,side);
        if (!fit) continue;
        const tx=fit.x/sx,ty=fit.y/sy,cos=Math.cos(fit.tilt),sin=Math.sin(fit.tilt);
        const anchors=Object.fromEntries(features.map(key=>{
          const p=a[key],x=p.x-a[eye].x,y=p.y-a[eye].y;
          return [key,{x:tx+cos*x-sin*y,y:ty+sin*x+cos*y}];
        }));
        if (frames[i-1].some(t=>t?.visible && overlapsFace(t,{anchors}))) continue;
        while (frames[i-1].length<=slot) frames[i-1].push({anchors,visible:false});
        frames[i-1][slot]={anchors,visible:true,sparse:true,partial:true,profile:true,entranceFrame:i,
          profileSpan:size*.74,croppedEyeReach:.25*fit.compression,
          leftEyeOpacity:Number(eye==='leftEye'),rightEyeOpacity:Number(eye==='rightEye'),noseOpacity:0,mouthOpacity:0};
      }
    }
  }

  // Compare the mouth in eye-line coordinates so an ordinary camera move
  // does not look like skin crossing the lips.
  function mouthView(gray, width, height, sx, sy, anchors) {
    const {leftEye:left,rightEye:right,mouth,nose}=anchors;
    const x=(left.x+right.x)/2,y=(left.y+right.y)/2;
    const dx=right.x-left.x,dy=right.y-left.y,d2=dx*dx+dy*dy;
    const interval=24, stride=49;
    if (d2*sx*sy<200) return null;
    const mx=Math.round(interval+interval*((mouth.x-x)*dx+(mouth.y-y)*dy)/d2);
    const my=Math.round(1+interval*((mouth.y-y)*dx-(mouth.x-x)*dy)/d2);
    if (mx<15 || mx>33 || my<12 || my>42) return null;
    const samples=new Uint8Array(stride*57), below=[], above=[];
    for (let row=0;row<57;row++) for (let col=0;col<stride;col++) {
      const u=(col-interval)/interval,v=(row-1)/interval;
      const px=Math.max(0,Math.min(width-1.01,(x+u*dx-v*dy)*sx));
      const py=Math.max(0,Math.min(height-1.01,(y+u*dy+v*dx)*sy));
      const ix=Math.floor(px),iy=Math.floor(py),fx=px-ix,fy=py-iy,k=iy*width+ix;
      const luma=(gray[k]*(1-fx)+gray[k+1]*fx)*(1-fy)+(gray[k+width]*(1-fx)+gray[k+width+1]*fx)*fy;
      samples[row*stride+col]=luma;
      if (Math.abs(col-mx)<=7 && Math.abs(row-my)<=4) below.push(luma);
      if (Math.abs(col-mx)<=9 && row>=my-12 && row<my-6) above.push(luma);
    }
    above.sort((a,b)=>a-b);
    below.sort((a,b)=>a-b);
    const upper=above[above.length>>1];
    const belowNose=((mouth.y-nose.y)*dx-(mouth.x-nose.x)*dy)/d2;
    return {samples,x:mx,y:my,upper,belowNose,gap:upper-below[Math.floor(below.length*.20)]};
  }

  // A dark covering has a continuous edge and a matte region that is much
  // deeper and wider than the lip line. An isolated dark pixel is insufficient.
  function clothMouthCover(view) {
    const {samples,x,y,upper}=view, stride=49, bands=[];
    const dark=Math.min(85,upper*.5);
    if (upper<65) return;
    for (let u=-12;u<=12;u+=3) {
      const at=row=>samples[row*stride+x+u];
      for (let edge=y-6;edge<=Math.min(y+12,45);edge++) {
        if (at(edge)>dark || at(edge-1)<=dark ||
            Math.max(at(edge-2),at(edge-3))<Math.max(.65*upper,at(edge)+35)) continue;
        let end=edge+1;
        while (end<57 && at(end)<dark+7) end++;
        if (end-edge<9) continue;
        let sum=0,squares=0,length=0;
        for (let row=edge+2;row<Math.min(end,edge+12);row++) {
          const value=at(row);
          sum+=value; squares+=value*value; length++;
        }
        const matte=squares/length-(sum/length)**2;
        const rim=end<55 && Math.max(at(end),at(end+1),at(end+2))>dark+20;
        if (matte<210) {
          bands.push({offset:edge-y,u,matte,rim});
          break;
        }
      }
    }
    const coherent=bands.filter(b=>bands.some(p=>Math.abs(p.u-b.u)===3 && Math.abs(p.offset-b.offset)<=3));
    if (coherent.length<5 || coherent.filter(b=>b.matte<65).length<4 ||
        coherent.filter(b=>b.rim).length<3 || !coherent.some(b=>b.u===0)) return;
    const center=coherent.find(b=>b.u===0);
    const near=center.offset<=5 && coherent.filter(b=>b.offset<=6).length>=6;
    if (near) return {near};
    // A weak, low edge can come from a mask under visibly exposed lips.
    // Keep that mouth when its crease spans the expected position.
    const lipColumns=[-6,-4,-2,0,2,4,6].filter(u=>{
      const at=row=>samples[row*stride+x+u];
      const low=Math.min(at(y-2),at(y-1),at(y),at(y+1),at(y+2));
      return Math.max(at(y-4),at(y-5))-low>=19 && Math.max(at(y+4),at(y+5))-low>=19;
    });
    if ((lipColumns.length<5 || view.belowNose<.33) && center.offset<=10) return {near:false};
  }

  // Sample the same broad fabric area in color while this frame is in memory.
  // A band at the lips and well below them separates blue cloth from lipstick.
  function blueMouthCover(rgba,w,h,sx,sy,{leftEye,rightEye,mouth}) {
    const dx=rightEye.x-leftEye.x,dy=rightEye.y-leftEye.y;
    if (Math.hypot(dx*sx,dy*sy)<15) return false;
    const bluePixels=rows=>{
      let count=0;
      for (const v of rows) for (let col=-5;col<=5;col++) {
        const u=col*.07;
        const x=Math.round((mouth.x+u*dx-v*dy)*sx),y=Math.round((mouth.y+u*dy+v*dx)*sy);
        if (x<0 || x>=w || y<0 || y>=h) continue;
        const p=(y*w+x)*4,r=rgba[p],g=rgba[p+1],b=rgba[p+2];
        if (b-r>25 && g-r>15 && b>=g-4) count++;
      }
      return count;
    };
    return bluePixels([-.09,0,.09])>=23 && bluePixels([.16,.22,.29])>=25 &&
      bluePixels([-.91,-.81,-.69])<=14;
  }

  function risingMouthPatches(previous, current) {
    const stride=49, a=previous.samples,b=current.samples, votes=[];
    for (const u of [-9,-5,0,5,9]) for (const v of [-4,0,4]) {
      const x=current.x+u,y=current.y+v,k=y*stride+x, offsets=[];
      let low=255,high=0;
      for (let row=-2;row<=2;row++) for (let col=-2;col<=2;col++) {
        const p=k+row*stride+col;
        offsets.push(p);
        low=Math.min(low,b[p]);high=Math.max(high,b[p]);
      }
      if (high-low<16 || x<10 || x>=39 || y<7 || y>38) continue;
      const stationary=offsets.reduce((sum,p)=>sum+Math.abs(a[p]-b[p]),0)/25;
      if (stationary<12) continue;
      let best=14, mx=0,my=0;
      for (let dy=-5;dy<=16;dy++) for (let dx=-8;dx<=8;dx++) {
        const shift=dy*stride+dx;
        let sum=0;
        for (const p of offsets) {
          sum+=Math.abs(a[p+shift]-b[p]);
          if (sum>best*25) break;
        }
        const cost=sum/25+Math.hypot(dx,dy)*.14;
        if (cost<best) {best=cost;mx=dx;my=dy;}
      }
      if (my>=4 && stationary-best>=8) votes.push({x:mx,y:my,strong:my>=8 && stationary>20 && best<8});
    }
    const group=Math.max(0,...votes.map(v=>votes.filter(q=>Math.hypot(v.x-q.x,v.y-q.y)<3.6).length));
    return {group,strong:votes.some(v=>v.strong)};
  }

  // Start a brief paint mask only when patches previously below a clearly
  // visible mouth move upward into it as its dark crease disappears.
  async function suppressCoveredMouths(source, cache, signal) {
    const {frames,images,width:w,height:h,delays}=cache, states=[], cloth=new Array(3);
    const sx=w/source.width,sy=h/source.height;
    let sliceStart=Date.now(), time=0;
    for (const [i,row] of frames.entries()) {
      if (Date.now()-sliceStart>18 && typeof setTimeout==='function') {
        await new Promise(resolve=>setTimeout(resolve,0));
        signal.throwIfAborted();
        sliceStart=Date.now();
      }
      const cut=sceneChanged(images[i-1],images[i]);
      time+=delays[i] || 100;
      const surfaces=cloth[i%3]=[];
      for (let slot=0;slot<Math.max(row.length,states.length);slot++) {
        const track=row[slot];
        if (!track?.visible || track.profile || track.inkLips || track.inkEyes || cache.subjects[slot]?.manuallyPlaced) {
          states[slot]=null;
          continue;
        }
        const view=mouthView(images[i],w,h,sx,sy,track.anchors);
        if (!view) {states[slot]=null;continue;}
        const band=track.mouthOpacity>0 && clothMouthCover(view);
        surfaces[slot]=band;
        if (i>=2 && !cut && band?.near && cloth[(i-1)%3]?.[slot]?.near && cloth[(i-2)%3]?.[slot]?.near===false &&
            !sceneChanged(images[i-2],images[i-1]) && delays[i-2]+delays[i-1]<=300) {
          // Motion blur can move the fitted mouth above the edge for one frame.
          // Use the next two observed coverings only within the same trajectory.
          const last=frames[i-2][slot], next=frames[i-1][slot];
          const a=last.anchors.nose,b=next.anchors.nose;
          const size=span(last.anchors), nextSize=span(next.anchors);
          if (Math.hypot(a.x-b.x,a.y-b.y)<Math.max(size,nextSize)*.85 &&
              Math.min(size,nextSize)>.7*Math.max(size,nextSize)) {
            frames[i-2][slot]={...last,mouthCovered:true};
          }
        }
        const old=states[slot];
        const state=states[slot]=!old || cut ? {gaps:[], previous:view, moving:false, covered:null} : old;
        const {gaps}=state;
        const recent=gaps.slice().sort((a,b)=>b-a);
        if (state.covered && (time-state.covered.time>3000 || view.gap>Math.min(.74*state.covered.gap,76))) {
          state.covered=null;
          gaps.length=0;
        }
        if (!state.covered && recent[3]>=36 && view.gap<recent[1]) {
          const rising=risingMouthPatches(state.previous,view);
          if (view.gap<.30*recent[1] && (rising.group>=3 || (state.moving && rising.strong))) {
            state.covered={gap:recent[1],time};
          }
          state.moving=rising.group>=2;
        } else {
          state.moving=false;
        }
        if (band?.near || state.covered) frames[i][slot]={...track,mouthCovered:true};
        state.previous=view;
        gaps.push(view.gap);
        if (gaps.length>5) gaps.shift();
      }
    }
  }

  async function prepareTracking(source,motion,signal,onTracking,through=source.frameCount-1) {
    const cache=motion.cache;
    if (cache.ready) return cache;
    const stop=Math.min(source.frameCount-1,through+entranceWindow+2);
    if (!cache.frames[stop]) {
      for await (const {canvas,index,delay} of source.frames(signal)) {
        signal.throwIfAborted();
        await motion.follow(canvas,index,signal,delay);
        onTracking?.(index+1,source.frameCount);
        if (index===stop) break;
      }
    }
    signal.throwIfAborted();
    // An interrupted first preview can open the filmstrip before detection has
    // finished. Keep that bounded look-ahead separate from future raw tracking.
    if (cache.ready) return cache;
    const complete=cache.frames.length===source.frameCount;
    const result={...cache,frames:cache.frames.map(row=>row.slice())};
    normalizeTrackedWearers(source,result);
    const entrances=await recoverEnteringEyes(source,result,signal);
    recoverRevealedProfiles(source,result);
    recoverFastTurnEyes(source,result,signal);
    await steadyMeasuredLandmarks(source,result,signal,entrances);
    await suppressCoveredMouths(source,result,signal);
    delete result.moments;
    result.ready=true;
    // Never publish a partly normalized timeline if another upload or scrub
    // interrupts this operation. Raw detector records stay reusable on retry.
    if (complete) { cache.frames=result.frames; cache.ready=true; }
    return complete ? cache : result;
  }

  async function preparePlacements(source,motion,edits,signal) {
    const cache=await prepareTracking(source,motion,signal);
    return planPlacements(source,cache,edits,signal);
  }

  async function trackedFacesAt(source,index,subjects,discoverFaces,signal) {
    const motion=tracker(source,subjects,discoverFaces);
    return frameFaces(source,await prepareTracking(source,motion,signal,null,index),index) || [];
  }

  async function trackedWearers(source,subjects,discoverFaces,signal) {
    const motion=tracker(source,subjects,discoverFaces);
    return indexWearers(source,await prepareTracking(source,motion,signal)).list;
  }

  async function previewEdits(source,index,edits,subjects,discoverFaces,signal) {
    const motion=tracker(source,subjects,discoverFaces);
    const frames=await preparePlacements(source,motion,edits,signal);
    return {records:frameFaces(source,motion.cache,index),placements:frames[index] || [],
      posterPlacements:frames[source.fitFrameIndex || 0] || []};
  }

  async function* renderFrames(source, {frame, photoRect, faces, body, subjects = body?.subjects || faces,
    discoverFaces = true, newFaceLook = faces[0], momentEdits = [], wearerStyles = {}, wearerSource,
    onFaceCount, onTracking, signal}, movie = false) {
    signal.throwIfAborted();
    // GIF palettes are expensive on long clips. MP4 encodes full-color,
    // even-sized frames at the editor's working resolution.
    const scale = movie ? 1 : Math.min(1, 640/Math.max(frame.width,frame.height),
      Math.sqrt(32_000_000/(frame.width*frame.height*source.frameCount)));
    const dimension = n => movie ? Math.max(2, 2*Math.round(n/2)) : Math.max(1, Math.round(n*scale));
    const output = surface(dimension(frame.width), dimension(frame.height), true);
    const sx = output.canvas.width/frame.width, sy = output.canvas.height/frame.height;
    const x = Math.round(photoRect.x*sx), y = Math.round(photoRect.y*sy);
    const w = Math.max(1,Math.round((photoRect.x+photoRect.width)*sx)-x);
    const h = Math.max(1,Math.round((photoRect.y+photoRect.height)*sy)-y);
    output.drawImage(frame,0,0,output.canvas.width,output.canvas.height);
    // Erase the poster underneath transparent regions and fractional crop edges.
    output.fillStyle = '#fff9e9';
    output.fillRect(Math.floor(photoRect.x*sx), Math.floor(photoRect.y*sy),
      Math.ceil((photoRect.x+photoRect.width)*sx)-Math.floor(photoRect.x*sx),
      Math.ceil((photoRect.y+photoRect.height)*sy)-Math.floor(photoRect.y*sy));
    const paint = surface(w,h,true);
    // Track the whole group so a solo selection keeps its identity when people move.
    const bodySubjectIndex = body?.subject ? subjects.indexOf(body.subject) : -1;
    const styles = new Map(faces.map(face => [subjects.indexOf(face), {...face,sizes:scaleFeatures(face)}]));
    const discover = discoverFaces && Boolean(faces.length);
    const motion = subjects.length ? tracker(source, subjects, discover) : null;
    if (motion && faces.length) await prepareTracking(source,motion,signal,onTracking);
    let wearerIds;
    if (motion?.cache.ready && Object.keys(wearerStyles).length) {
      if (wearerSource && wearerSource!==source) {
        const editor=tracker(wearerSource,subjects,discover);
        await prepareTracking(wearerSource,editor,signal);
        wearerIds=exportWearerIds(source,motion.cache,wearerSource,editor.cache);
      } else wearerIds=indexWearers(source,motion.cache).ids;
    }
    const corrections = motion && faces.length && momentEdits.length ? await planPlacements(source,motion.cache,momentEdits,signal) : null;
    const placements = corrections || [];
    if (faces.length) placementCache.set(source,placements);
    let maxFaces = 0;
    const followBody = body && bodyTracker(source, body);
    for await (const {canvas, delay, index} of source.frames(signal)) {
      signal.throwIfAborted();
      paint.resetTransform();
      paint.clearRect(0,0,w,h);
      paint.scale(w/source.width,h/source.height);
      paint.drawImage(canvas,0,0);
      const tracks = motion?.cache.ready ? motion.cache.frames[index] : motion ? await motion.follow(canvas,index,signal,delay) : [];
      signal.throwIfAborted();
      if (followBody) {
        const pose = await followBody(canvas, index, signal, tracks[bodySubjectIndex]);
        signal.throwIfAborted();
        if (pose) window.ClownBodyArt.draw(paint, pose, body.look, body.intensity);
      }
      const edits = placements[index] || [];
      if (!corrections && faces.length) placements[index]=edits;
      const overrides = new Map(edits.filter(state => state.slot >= 0).map(state => [state.slot,state]));
      const additions = edits.filter(state => state.slot < 0 && !state.edit.removed);
      if (onFaceCount) {
        const count = tracks.filter((t,i) => t.visible && !overrides.get(i)?.edit.removed).length + additions.length;
        if (count > maxFaces) { maxFaces = count; onFaceCount(count); }
      }
      for (const {edit,basis,anatomy} of additions) {
        const registered = styles.get(edit.subjectIndex);
        const style = {look:edit.look ?? registered?.look ?? newFaceLook?.look,
          intensity:edit.intensity ?? registered?.intensity ?? newFaceLook?.intensity};
        if (!style.look || !(style.intensity > 0)) continue;
        const points = fitPoints(basis,edit.anchors,anatomy,edit.rotation);
        const sizes = {...edit.sizes,...featureVisibility(edit.replaceProfile ? {} : edit),sequence:true};
        if (sizes.inkLips) sizes.mouth = (edit.adjustments?.mouth ?? 1)*(edit.adjustments?.all ?? 1);
        window.ClownPaint.draw(paint,points,style.look,style.intensity/100,
          sizes,edit.geometry || window.ClownMesh.referenceFace(),canvas);
      }
      for (let i=tracks.length-1; i>=0; i--) {
        const track = tracks[i];
        if (!track.visible) continue;
        const registered = styles.get(i);
        const correction = overrides.get(i);
        const edit = correction?.edit;
        if (edit?.removed) continue;
        const defaults = registered || (discover && i >= subjects.length && {
          look:edit?.look ?? subjects[soloLookSource(motion.cache,index)]?.look ?? newFaceLook?.look,
          intensity:edit?.intensity ?? newFaceLook?.intensity
        });
        if (!defaults) continue;
        const custom=wearerStyles[wearerIds?.[index]?.[i]];
        const style=custom ? {...defaults,...custom} : defaults;
        if (!style.look || !(style.intensity > 0)) continue;
        const fit = edit || registered;
        const anatomy = correction?.anatomy || track.anchors;
        const anchors = fit ? fitPoints(correction?.basis || motion.bases[i],fit.anchors,anatomy,fit.rotation) : anatomy;
        const manual = edit?.replaceProfile;
        const savedVisibility=correction?.exact && edit.profile != null ? edit : track;
        const sizes = {...fit?.sizes,...paintVisibility(manual ? {} : savedVisibility),sequence:true};
        if (sizes.inkLips) sizes.mouth = (fit?.adjustments?.mouth ?? 1)*(fit?.adjustments?.all ?? 1);
        const geometry = manual ? window.ClownMesh.referenceFace() : correction?.exact && edit.geometry ? edit.geometry :
          unpackMesh(track.shape || track,fit?.geometry || (track.profile ? null : window.ClownMesh.referenceFace()));
        window.ClownPaint.draw(paint,anchors,style.look,style.intensity/100,sizes,geometry,canvas);
      }
      output.fillRect(x,y,w,h);
      output.drawImage(paint.canvas,x,y,w,h);
      yield {canvas:output.canvas,delay};
    }
  }

  async function encode(source, options) {
    const frames = renderFrames(source, options);
    try {
      return await window.ClownPrintEffects.encodeFrames({frameCount:source.frameCount, repeat:source.repeat,
        localPalette:true, signal:options.signal, onFrame:options.onFrame,
        async next() {
          const {value, done} = await frames.next();
          if (done) throw Error('The animation ended before the expected frame.');
          return value;
        }});
    } finally {
      await frames.return();
    }
  }

  window.ClownGifRender = {encode, renderFrames, facesAt, trackedFacesAt, trackedWearers, placementsAt, previewEdits, fitPoints};
})();
