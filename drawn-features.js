(() => {
  'use strict';

  // Ink and flat pigment survive GIF quantization differently from skin.
  // Find bounded lip-color islands, then ask for a dark crease, an ink outline
  // and adjacent lighter face material before treating an island as anatomy.
  function lipIslands(frame) {
    const {width:w, height:h, gray, image:{data}} = frame;
    const pigment = new Uint8Array(w*h);
    for (let i=0; i<pigment.length; i++) {
      const r=data[4*i], g=data[4*i+1], b=data[4*i+2], red=r-g;
      if (red>Math.max(10,(g+25)*.23) && r-b>10 && g-b<red*.65+5 && r>34 && data[4*i+3]>220) pigment[i]=1;
    }
    // Bridge narrow pen strokes, antialiased edges and foreground straws for
    // measurement. Only the original pigment pixels can receive paint.
    const labels = pigment.slice();
    const gap=Math.max(1,Math.min(4,Math.round(Math.min(w,h)*.018)));
    for (let y=0; y<h; y++) {
      let last=-w;
      for (let x=0; x<w; x++) if (pigment[y*w+x]) {
        if (x-last<=gap+1) labels.fill(1,y*w+last,y*w+x);
        last=x;
      }
    }
    const queue=new Int32Array(w*h), hits=[];
    const at=(x,y)=>gray[Math.max(0,Math.min(h-1,Math.round(y)))*w+Math.max(0,Math.min(w-1,Math.round(x)))];
    for (let seed=0; seed<labels.length; seed++) {
      if (labels[seed]!==1) continue;
      let count=1,l=w,t=h,r=0,b=0;
      queue[0]=seed; labels[seed]=2;
      function add(i) { if (labels[i]===1) { labels[i]=2; queue[count++]=i; } }
      for (let k=0;k<count;k++) {
        const i=queue[k],x=i%w,y=Math.floor(i/w);
        l=Math.min(l,x); r=Math.max(r,x); t=Math.min(t,y); b=Math.max(b,y);
        if (x) add(i-1);
        if (x+1<w) add(i+1);
        if (y) add(i-w);
        if (y+1<h) add(i+w);
      }
      const width=r-l+1, height=b-t+1;
      if (count<24 || width<8 || height<4 || width> .66*w || width<.76*height || width>7*height || count<width*height*.27) continue;
      const upper=new Int16Array(width).fill(h), lower=new Int16Array(width).fill(-1);
      let mass=0, sum=0, cx=0, cy=0, uniform=0;
      for (let k=0;k<count;k++) {
        const i=queue[k];
        if (!pigment[i]) continue;
        const x=i%w, y=Math.floor(i/w);
        upper[x-l]=Math.min(upper[x-l],y); lower[x-l]=Math.max(lower[x-l],y);
        mass++; cx+=x; cy+=y; sum+=gray[i];
        if (x && y && Math.abs(gray[i]-gray[i-1])+Math.abs(gray[i]-gray[i-w])<8) uniform++;
      }
      const fill=mass/(width*height), tone=sum/mass;
      if (fill<.24 || uniform<.18*mass) continue;
      let n=0, seam=0, outline=0, light=0;
      for (let j=1;j<width-1;j++) {
        const x=l+j,a=upper[j],z=lower[j],d=z-a+1;
        if (d<4) continue;
        let topTone=0,bottomTone=0,crease=255;
        for (let k=0;k<Math.ceil(d*.40);k++) {
          topTone=Math.max(topTone,at(x,a+k)); bottomTone=Math.max(bottomTone,at(x,z-k));
        }
        for (let k=Math.floor(d*.23);k<=d*.70;k++) crease=Math.min(crease,at(x,a+k));
        if (Math.min(topTone,bottomTone)-crease>Math.max(13,tone*.19)) seam++;
        if (topTone-Math.min(at(x,a-1),at(x,a-2),at(x,a-3))>tone*.22+3) outline++;
        if (bottomTone-Math.min(at(x,z+1),at(x,z+2),at(x,z+3))>tone*.22+3) outline++;
        const offset=Math.max(3,height*.35);
        if (Math.max(at(x,a-offset),at(x,z+offset),at(x,a-offset-2),at(x,z+offset+2))>tone+30) light++;
        n++;
      }
      if (n<4 || seam/n<.24 || outline/(2*n)<.27 || light/n<.35) continue;
      const x=cx/mass+.5,y=cy/mass+.5;
      const flank=side=>[-.14,0,.14].reduce((v,dy)=>v+at(side<0?l-width*.17:r+width*.17,y+dy*height),0)/3;
      const left=flank(-1), right=flank(1), intoHead=right>left ? 1 : -1;
      // For a mouth with no usable eyes there must be an asymmetric muzzle:
      // near-white face around the back/top of a dark-outlined, split lip
      // protruding into darker background. No estimate from one arc alone.
      const cheekX=x+intoHead*width*.50;
      const muzzle=uniform/mass>.43 && fill>.41 && seam/n>.35 && outline/(2*n)>.64 &&
        light/n>.5 && Math.max(left,right)>tone+33 && Math.abs(left-right)>40 &&
        at(cheekX,y-height*.68)>tone+24 && r<w-1 && l>0;
      hits.push({x,y,width,height,tone,intoHead,muzzle,pixels:queue.slice(0,count).filter(i=>pigment[i] && gray[i]>tone*.60)});
    }
    return hits;
  }

  // Trace the actual pigment boundaries (including holes). Connected runs
  // of straight pixel edges need only their endpoints in the cached fit.
  function contours(hit, frame, anchors) {
    const w=frame.width,stride=w+1;
    const cells=new Set(hit.pixels), edges=new Map();
    function edge(a,b) {
      const ends=edges.get(a);
      if (ends) ends.push(b); else edges.set(a,[b]);
    }
    for (const i of cells) {
      const x=i%w,y=Math.floor(i/w),a=y*stride+x;
      if (!cells.has(i-w)) edge(a,a+1);
      if (x===w-1 || !cells.has(i+1)) edge(a+1,a+1+stride);
      if (!cells.has(i+w)) edge(a+1+stride,a+stride);
      if (!x || !cells.has(i-1)) edge(a+stride,a);
    }
    const rings=[], dx=anchors.rightEye.x-anchors.leftEye.x,dy=anchors.rightEye.y-anchors.leftEye.y;
    const length2=dx*dx+dy*dy;
    while (edges.size) {
      const first=edges.keys().next().value, ring=[];
      let corner=first,lastStep=0;
      do {
        const neighbors=edges.get(corner);
        if (!neighbors) break;
        const next=neighbors.pop();
        if (!neighbors.length) edges.delete(corner);
        const step=next-corner;
        if (step!==lastStep) {
          const x=(corner%stride)/frame.scale-anchors.mouth.x;
          const y=Math.floor(corner/stride)/frame.scale-anchors.mouth.y;
          ring.push({x:(x*dx+y*dy)/length2,y:(y*dx-x*dy)/length2});
        }
        lastStep=step; corner=next;
      } while (corner!==first);
      if (ring.length>=3) rings.push(ring);
    }
    return rings;
  }

  function findPupil(frame, point, span) {
    const {scale,width:w,height:h,gray}=frame;
    const x=point.x*scale, y=point.y*scale, r=Math.max(4,span*.52*scale);
    const l=Math.max(0,Math.floor(x-r)), t=Math.max(0,Math.floor(y-r));
    const ww=Math.min(w-1,Math.ceil(x+r))-l+1, hh=Math.min(h-1,Math.ceil(y+r))-t+1;
    if (ww<4 || hh<4) return null;
    let darkest=255, light=0;
    for (let j=0;j<hh;j++) for (let i=0;i<ww;i++) {
      const v=gray[(t+j)*w+l+i]; darkest=Math.min(darkest,v); light=Math.max(light,v);
    }
    if (light-darkest<70) return null;
    // A thick ink-filled pupil has a much deeper interior than a nearby brow
    // stroke or lash. Two distance passes find that interior even when the
    // bounding boxes of the eye and eyebrow overlap.
    const floor=darkest+(light-darkest)*.16, pitch=ww+2;
    const depth=new Float32Array(pitch*(hh+2));
    for (let j=1;j<=hh;j++) for (let i=1;i<=ww;i++) {
      if (gray[(t+j-1)*w+l+i-1]>floor) continue;
      const k=j*pitch+i;
      depth[k]=Math.min(depth[k-1]+1,depth[k-pitch]+1,depth[k-pitch-1]+1.414,depth[k-pitch+1]+1.414);
    }
    let best=0, bx=0, by=0;
    for (let j=hh;j>0;j--) for (let i=ww;i>0;i--) {
      const k=j*pitch+i;
      depth[k]=Math.min(depth[k], depth[k+1]+1,depth[k+pitch]+1,depth[k+pitch-1]+1.414,depth[k+pitch+1]+1.414);
      const d=Math.hypot(l+i-.5-x,t+j-.5-y)/r;
      const score=depth[k]*(1-.48*d*d);
      if (score>best && d<.95) { best=score; bx=i; by=j; }
    }
    if (best<1.45) return null;
    const radius=depth[by*pitch+bx];
    // Measure independent horizontal/vertical extents through the dark core.
    function extent(dx,dy) {
      let count=0;
      for (let i=bx+dx,j=by+dy; i>0 && j>0 && i<=ww && j<=hh && depth[j*pitch+i]>0; i+=dx,j+=dy) count++;
      return Math.min(radius*2,count)+.5;
    }
    const left=extent(-1,0),right=extent(1,0),up=extent(0,-1),down=extent(0,1);
    return {x:(l+bx-.5+(right-left)*.45)/scale, y:(t+by-.5+(down-up)*.45)/scale,
      rx:(left+right)*.51/scale, ry:(up+down)*.51/scale};
  }

  function fit(frame, measured) {
    const faces=[...measured], sc=frame.scale;
    const used=new Set();
    for (const hit of lipIslands(frame).sort((a,b)=>b.pixels.length-a.pixels.length)) {
      const mouth={x:hit.x/sc,y:hit.y/sc};
      let best=-1,error=Infinity,contained=false;
      for (let i=0;i<faces.length;i++) {
        const face=faces[i],a=face.anchors;
        const span=Math.max(1,Math.hypot(a.rightEye.x-a.leftEye.x,a.rightEye.y-a.leftEye.y));
        const dist=Math.hypot(mouth.x-a.mouth.x,mouth.y-a.mouth.y)/span;
        if (dist<2) contained=true;
        if (face.mesh || face.profile || face.mouthOpacity===0 || used.has(i) || hit.width/sc<span*.7 ||
            hit.width/sc>span*3.2 || dist>.85 || dist>=error) continue;
        best=i; error=dist;
      }
      if (best>=0) {
        const face=faces[best],a=face.anchors,span=Math.hypot(a.rightEye.x-a.leftEye.x,a.rightEye.y-a.leftEye.y);
        const pupils=[a.leftEye,a.rightEye].map(p=>findPupil(frame,p,span));
        const [leftEye,rightEye]=pupils.map((p,i)=>p ? {x:p.x,y:p.y} : [a.leftEye,a.rightEye][i]);
        const d=Math.hypot(leftEye.x-rightEye.x,leftEye.y-rightEye.y);
        if (d<span*.6 || d>span*1.55) continue;
        // Move the sparse nose with the measured eye line. On broad drawn
        // grins a human-model nose may otherwise lie inside the upper lip.
        const nose={x:a.nose.x+(leftEye.x+rightEye.x-a.leftEye.x-a.rightEye.x)/2,
          y:a.nose.y+(leftEye.y+rightEye.y-a.leftEye.y-a.rightEye.y)/2};
        const ux=(rightEye.x-leftEye.x)/d,uy=(rightEye.y-leftEye.y)/d;
        let lipClearance=Infinity;
        for (const pixel of hit.pixels) {
          const x=((pixel%frame.width)+.5)/sc-nose.x;
          const y=(Math.floor(pixel/frame.width)+.5)/sc-nose.y;
          if (Math.abs(x*ux+y*uy)<d*.12) lipClearance=Math.min(lipClearance,y*ux-x*uy);
        }
        const lift=Math.max(0,Math.min(d*.22,d*.14-lipClearance));
        nose.x+=uy*lift; nose.y-=ux*lift;
        const anchors={...a,leftEye,rightEye,nose,mouth};
        faces[best]={...face,anchors,inkLips:contours(hit,frame,anchors),
          inkEyes:pupils.map(p=>p && ({rx:Math.min(.37,p.rx/d),ry:Math.min(.29,p.ry/d)}))};
        used.add(best);
      } else if (!contained && hit.muzzle && faces.length<8) {
        const span=hit.width/sc;
        // Four editable reference points define orientation even when only
        // the lips are exposed. Visibility flags keep the other guides bare.
        const cx=mouth.x+.47*hit.intoHead*span,cy=mouth.y-1.15*span;
        const anchors={leftEye:{x:cx-span/2,y:cy},rightEye:{x:cx+span/2,y:cy},
          nose:{x:mouth.x,y:mouth.y-.60*span},mouth};
        faces.push({anchors,inferred:true,profile:true,profileSpan:span,inkLips:contours(hit,frame,anchors),
          leftEyeOpacity:0,rightEyeOpacity:0,noseOpacity:0,mouthOpacity:1});
      }
    }
    return faces;
  }

  window.ClownDrawing={fit};
})();
