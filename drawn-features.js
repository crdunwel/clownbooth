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
    // Bridge narrow pen strokes, antialiased edges and straws for measurement;
    // the paint contour separately checks the color of the original pixels.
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
      hits.push({x,y,l,t,width,height,tone,intoHead,muzzle,pixels:queue.slice(0,count).filter(i=>pigment[i] && gray[i]>tone*.60)});
    }
    return hits;
  }

  // Detection needs strongly colored pixels. Once an outlined lip is verified,
  // use its own pigment as the color reference to recover the quieter tones
  // between those samples. Work only in a small crop and stop at ink or a straw.
  let lipContext;
  function lipSurface(hit, frame) {
    const {width:stride, scale, source} = frame;
    const coarse = new Set(hit.pixels);
    let rg=0, rb=0;
    const thumbnail=frame.image.data;
    for (const k of coarse) {
      const i=k*4;
      rg+=thumbnail[i]-thumbnail[i+1]; rb+=thumbnail[i]-thumbnail[i+2];
    }
    rg/=coarse.size; rb/=coarse.size;
    const factor=source ? Math.max(1, Math.min(1/scale, 2, 160/Math.max(hit.width,hit.height))) : 1;
    const margin=Math.ceil(Math.min(hit.width,hit.height)*.7);
    const x=Math.floor(Math.max(0,hit.l-margin)*factor), y=Math.floor(Math.max(0,hit.t-margin)*factor);
    const w=Math.ceil(Math.min(stride,hit.l+hit.width+margin)*factor)-x;
    const h=Math.ceil(Math.min(frame.height,hit.t+hit.height+margin)*factor)-y;
    let data=frame.image.data, pitch=stride, offset=y*stride+x;
    if (factor>1) {
      lipContext ||= document.createElement('canvas').getContext('2d',{willReadFrequently:true});
      lipContext.canvas.width=w;
      lipContext.canvas.height=h;
      const fineScale=scale*factor;
      lipContext.drawImage(source,x/fineScale,y/fineScale,w/fineScale,h/fineScale,0,0,w,h);
      data=lipContext.getImageData(0,0,w,h).data; pitch=w; offset=0;
    }

    const state=new Uint8Array(w*h), queue=new Int32Array(w*h);
    let count=0;
    const minTone=hit.tone*.73, maxTone=hit.tone*1.62+6;
    const rgTolerance=Math.max(21,rg*.65), rbTolerance=Math.max(23,rb*.7);
    for (let v=0;v<h;v++) for (let u=0;u<w;u++) {
      const k=v*w+u, i=4*(offset+v*pitch+u), r=data[i], g=data[i+1], b=data[i+2];
      const tone=.299*r+.587*g+.114*b;
      if (data[i+3]<221 || tone<minTone || tone>maxTone || r-g<2 || r-b<1 ||
          Math.abs(r-g-rg)>rgTolerance || Math.abs(r-b-rb)>rbTolerance) continue;
      const seed=Math.floor((y+v+.5)/factor)*stride+Math.floor((x+u+.5)/factor);
      if (coarse.has(seed)) { state[k]=2; queue[count++]=k; }
      else state[k]=1;
    }
    function visit(k) {
      if (state[k]===1) { state[k]=2; queue[count++]=k; }
    }
    // Bound the distance from verified pigment even if a similarly colored
    // hand or background meets the mouth at a broken outline.
    let read=0;
    for (let step=0;step<Math.ceil(margin*factor) && read<count;step++) {
      const end=count;
      for (;read<end;read++) {
        const k=queue[read], u=k%w;
        if (u) visit(k-1);
        if (u+1<w) visit(k+1);
        if (k>=w) visit(k-w);
        if (k+w<state.length) visit(k+w);
      }
    }
    // Stay on one sampling grid across frames. Fall back only when the native
    // crop has too little support to reproduce the measured pigment.
    const originalArea=coarse.size*factor*factor;
    if (count<originalArea*.72) return {pixels:coarse,width:stride,scale,x:0,y:0};
    return {pixels:queue.subarray(0,count),width:w,scale:scale*factor,x,y};
  }

  function surfaceCenter(surface) {
    let x=0, y=0, count=0;
    for (const p of surface.pixels) { x+=p%surface.width; y+=Math.floor(p/surface.width); count++; }
    return {x:(surface.x+x/count+.5)/surface.scale,y:(surface.y+y/count+.5)/surface.scale};
  }

  // Trace the actual pigment boundaries (including holes). Connected runs
  // of straight pixel edges need only their endpoints in the cached fit.
  function contours(surface, anchors) {
    const w=surface.width,stride=w+1;
    const cells=new Set(surface.pixels), edges=new Map();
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
          const x=(surface.x+corner%stride)/surface.scale-anchors.mouth.x;
          const y=(surface.y+Math.floor(corner/stride))/surface.scale-anchors.mouth.y;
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
        // Weakly colored areas can swap which lip lobe provides the most seed
        // pixels. The complete traced surface is the stable adjustment origin.
        const surface=lipSurface(hit,frame);
        const anchors={...a,leftEye,rightEye,nose,mouth:surfaceCenter(surface)};
        faces[best]={...face,anchors,inkLips:contours(surface,anchors),
          inkEyes:pupils.map(p=>p && ({rx:Math.min(.37,p.rx/d),ry:Math.min(.29,p.ry/d)}))};
        used.add(best);
      } else if (!contained && hit.muzzle && faces.length<8) {
        const span=hit.width/sc;
        // Four editable reference points define orientation even when only
        // the lips are exposed. Visibility flags keep the other guides bare.
        const surface=lipSurface(hit,frame), center=surfaceCenter(surface);
        const cx=center.x+.47*hit.intoHead*span,cy=center.y-1.15*span;
        const anchors={leftEye:{x:cx-span/2,y:cy},rightEye:{x:cx+span/2,y:cy},
          nose:{x:center.x,y:center.y-.60*span},mouth:center};
        faces.push({anchors,inferred:true,profile:true,profileSpan:span,inkLips:contours(surface,anchors),
          leftEyeOpacity:0,rightEyeOpacity:0,noseOpacity:0,mouthOpacity:1});
      }
    }
    return faces;
  }

  // Large outlined eyes, lipstick and cool-colored flat fills are a better
  // guide than a human mesh on some cartoons. Keep this out of frame tracking.
  function illustrated({image:{data},gray}) {
    let light=0, ink=0, cool=0, lip=0;
    for(let i=0;i<gray.length;i++) {
      const r=data[4*i],g=data[4*i+1],b=data[4*i+2];
      if(gray[i]>210) light++;
      if(gray[i]<55) ink++;
      if(Math.max(g,b)>r+18 && gray[i]>70) cool++;
      if(r>g+18 && r>b+10 && Math.abs(g-b)<25) lip++;
    }
    return light>gray.length*.12 && ink>gray.length*.015 && cool>gray.length*.006 && lip>gray.length*.0005;
  }

  function comics(frame,faces,limit=8) {
    const {width:w,height:h,scale,gray,image:{data}}=frame;
    const tags=new Uint8Array(gray.length);
    for(let i=0;i<tags.length;i++) {
      const r=data[4*i],g=data[4*i+1],b=data[4*i+2];
      if(data[4*i+3]<225) continue;
      if(gray[i]>160 && Math.max(r,g,b)-Math.min(r,g,b)<30) tags[i]=1;
      else if(r>g+18 && r>b+10 && Math.abs(g-b)<25 && gray[i]>50) tags[i]=2;
    }
    const queue=new Int32Array(tags.length), whites=[],lips=[];
    for(let seed=0;seed<tags.length;seed++) {
      const kind=tags[seed];
      if(!kind) continue;
      let n=1,l=w,r=0,t=h,b=0;
      queue[0]=seed; tags[seed]=0;
      function add(i) { if(tags[i]===kind) { tags[i]=0; queue[n++]=i; } }
      for(let k=0;k<n;k++) {
        const i=queue[k],x=i%w,y=Math.floor(i/w);
        l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);
        if(x) add(i-1);
        if(x+1<w) add(i+1);
        if(y) add(i-w);
        if(y+1<h) add(i+w);
      }
      const width=r-l+1,height=b-t+1;
      if(n<16 || width<7 || height<4 || width<(kind===1 ? .84 : 1.17)*height || width>4.8*height ||
         n<.16*width*height || width>w*.74 || l<1 || r>=w-1 || t<1 || b>=h-1) continue;
      const part={x:(l+r+1)/2,y:(t+b+1)/2,l,r,t,b,n,width,height};
      if(kind===1) whites.push(part);
      else if(width>=16 && n>=40 && n<=100000) lips.push({...part,pixels:queue.slice(0,n)});
    }
    if(!lips.length || !whites.length || lips.length>80 || whites.length>2000) return faces;
    const index=(x,y)=>Math.floor(y)*w+Math.floor(x);
    const fill=(x,y)=>{
      if(x<0 || x>=w || y<0 || y>=h) return false;
      const i=index(x,y);
      return Math.max(data[4*i+1],data[4*i+2])>data[4*i]+17 && gray[i]>65;
    };
    const drawn=[];
    for(const lip of lips.sort((a,b)=>b.n-a.n)) {
      const {width:d,x,y}=lip;
      // Check for a big bounded white shape directly above the lip, against
      // an expanse of colored cheek. Thin highlight streaks aren't eyes.
      const eyes=whites.filter(e=>e.width>.18*d && e.width<.93*d && e.height>.105*d &&
        e.height<.57*d && e.n>.016*d*d && Math.abs(e.x-x)<.57*d && y-e.y>.28*d && y-e.y<1.1*d)
        .sort((a,b)=>b.n-a.n);
      if(!eyes.length) continue;
      const a=eyes[0], b=eyes.find(e=>Math.abs(e.x-a.x)>.3*d && Math.abs(e.y-a.y)<.14*d &&
        e.n>a.n*.36 && Math.abs((e.x+a.x)/2-x)<.24*d);
      const cy=b?(a.y+b.y)/2:a.y;
      function cheek(side) {
        let n=0;
        for(let i=0;i<9;i++) for(let j=0;j<9;j++) {
          if(fill(x+side*d*(.4+i*.043),cy+(y-cy)*j/10)) n++;
        }
        return n/81;
      }
      const left=cheek(-1),right=cheek(1);
      function ink(e) {
        let outer=0, dark=0;
        const r=Math.ceil(d*.07);
        for(let x=e.l;x<=e.r;x++){
          let above=false,below=false;
          for(let y=e.t-r;y<=e.b+r;y++) if(gray[index(x,y)]<65){
            if(y<e.y)above=true;else below=true;
            if(y>=e.t&&y<=e.b)dark++;
          }
          outer+=Number(above)+Number(below);
        }
        return [outer/e.width/2, dark/(e.width*e.height)];
      }
      if(Math.max(left,right)<.34 || ink(lip)[0]<.73) continue;
      const outlined=e=>{ const [rim,dark]=ink(e);return rim>.78 && dark>.08; };
      if(!outlined(a) || (b && !outlined(b))) continue;
      const dir=left>right?1:-1;
      if(!b && (Math.max(left,right)<.5 || Math.min(left,right)>.22 || a.width<.32*d)) continue;
      const point=(x,y)=>({x:x/scale,y:y/scale});
      let first,second;
      if(b) {
        [first,second]=[a,b].sort((p,q)=>p.x-q.x);
        // A thick, dark pupil can split the sclera into two components.
        function complete(e,side) {
          if(e.width>=.36*d) return e;
          const edge=whites.find(p=>p!==e && side*(p.x-e.x)>0 &&
            Math.abs(p.x-e.x)<(e.width+p.width)/2+.13*d &&
            p.width>.10*d && Math.abs(p.y-e.y)<.08*d && p.height>.5*e.height);
          return edge ? {x:(Math.min(edge.l,e.l)+Math.max(edge.r,e.r)+1)/2,y:e.y} : e;
        }
        first=complete(first,-1);
        second=complete(second,1);
      } else {
        // The pupil often touches the outline at the leading edge.
        const near={x:a.x+dir*Math.min(.09*d,.25*a.width),y:a.y};
        const far={x:near.x-dir*.74*d,y:a.y};
        [first,second]=dir>0?[far,near]:[near,far];
      }
      const surface={pixels:lip.pixels,width:w,scale,x:0,y:0};
      const mouth=surfaceCenter(surface);
      const nose=point(b?(first.x+second.x)/2:x+dir*.24*d,cy+.56*(y-cy));
      const anchors={leftEye:point(first.x,first.y),rightEye:point(second.x,second.y),nose,mouth};
      const eyeSpan=Math.hypot(first.x-second.x,first.y-second.y);
      const opening={rx:.38,ry:Math.min(.22,.42*a.height/eyeSpan)};
      const face={anchors,inferred:true,inkLips:contours(surface,anchors),inkEyes:[opening,opening]};
      if(!b) Object.assign(face,{profile:true,profileSpan:eyeSpan/scale,
        leftEyeOpacity:dir<0?1:0,rightEyeOpacity:dir>0?1:0,noseOpacity:1,mouthOpacity:1});
      if(!drawn.some(f=>Math.hypot(f.anchors.mouth.x-mouth.x,f.anchors.mouth.y-mouth.y)<.8*d/scale)) drawn.push(face);
      if(drawn.length>=limit) break;
    }
    if(!drawn.length) return faces;
    // Reconcile duplicate human-model hits. Small, sharply outlined symbols
    // with white text on saturated fabric can look like faces to the mesh.
    function emblem(face) {
      const {leftEye:l,rightEye:r,nose}=face.anchors;
      const s=scale*Math.hypot(l.x-r.x,l.y-r.y);
      if(drawn.length<2 || s>.05*Math.max(w,h) || Math.abs(l.y-r.y)*scale<.4*s) return false;
      let light=0,black=0,vivid=0,n=0;
      for(let y=Math.max(0,Math.floor(nose.y*scale-s));y<Math.min(h,nose.y*scale+s);y++) {
        for(let x=Math.max(0,Math.floor(nose.x*scale-s));x<Math.min(w,nose.x*scale+s);x++) {
          const i=index(x,y),r=data[4*i],g=data[4*i+1],b=data[4*i+2];
          if(Math.min(r,g,b)>195) light++;
          if(Math.max(r,g,b)<75) black++;
          if(Math.max(r,g,b)-Math.min(r,g,b)>60) vivid++;
          n++;
        }
      }
      return light>.12*n && black>.04*n && vivid>.3*n;
    }
    const pending=new Set(drawn),out=[];
    for(const face of faces) {
      const m=face.anchors.mouth;
      const match=drawn.find(f=>Math.hypot(m.x-f.anchors.mouth.x,m.y-f.anchors.mouth.y)<
        1.45*Math.hypot(f.anchors.leftEye.x-f.anchors.rightEye.x,f.anchors.leftEye.y-f.anchors.rightEye.y));
      if(match) {
        if(pending.delete(match)) out.push(match);
      } else if(!emblem(face)) out.push(face);
    }
    return [...out,...pending].slice(0,limit);
  }

  window.ClownDrawing={fit,findPupil,illustrated,comics};
})();
