(() => {
  'use strict';

  // A sparse fit can bracket one eye twice when the face turns away. Look
  // for the eye socket and the contour of the nose in a local side view.
  function sideView(source, {leftEye,rightEye,nose,mouth}) {
    const span=Math.hypot(rightEye.x-leftEye.x,rightEye.y-leftEye.y);
    const mid={x:(leftEye.x+rightEye.x)/2,y:(leftEye.y+rightEye.y)/2};
    const turn=Math.sign(nose.x-mid.x);
    if (span<32 || Math.abs(nose.x-mid.x)<span*.55 || nose.y-mid.y<span*.24 ||
        mouth.y-nose.y<span*.28 || (mouth.x-mid.x)*turn<span*.38) return null;

    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=144;
    const ctx=canvas.getContext('2d');
    const scale=48/span;
    ctx.setTransform(turn*scale,0,0,scale,48-turn*scale*mid.x,54-scale*mid.y);
    ctx.drawImage(source,0,0);
    const data=ctx.getImageData(0,0,144,144).data;
    function read(x,y) {
      const i=(144*y+x)*4;
      if (data[i+3]<240) return NaN;
      return (data[i]+2*data[i+1]+data[i+2])/4;
    }
    const project=(x,y)=>({x:mid.x+turn*(x-48)/scale,y:mid.y+(y-54)/scale});

    // The strongest outline must run forward below the brow and recede
    // again under the tip. Ignore transparent image edges.
    const predicted = 54+Math.round((nose.y-mid.y)*scale);
    if (predicted>104) return null;
    const edges=[];
    for(let y=28;y<=predicted+32;y+=2) {
      let contrast=0, edge;
      for(let x=58;x<=120;x++) {
        const diff=read(x-4,y)+read(x-2,y)-read(x+2,y)-read(x+4,y);
        if(Math.abs(diff)>Math.abs(contrast)) { contrast=diff; edge=x; }
      }
      if (Math.abs(contrast)>45) edges.push({x:edge,y,contrast});
    }
    const peak=edges.filter(p=>Math.abs(p.y-predicted)<=16).sort((a,b)=>b.x-a.x)[0];
    if(!peak) return null;
    const arc=edges.filter(p=>p.contrast*peak.contrast>0 && Math.abs(p.y-peak.y)<=18 && Math.abs(p.x-peak.x)<9);
    if(arc.length<10) return null;
    const tip=arc.reduce((sum,p)=>sum+p.y,0)/arc.length;
    const forward=arc.reduce((sum,p)=>sum+p.x,0)/arc.length;
    const recess=edges.filter(p=>p.x<forward-10 && p.contrast*peak.contrast>0);
    if (recess.filter(p=>p.y<tip-16).length<2 || recess.filter(p=>p.y>tip+16).length<2) return null;
    if (Math.abs((forward-48)-(nose.x-mid.x)*turn*scale)>16) return null;

    // Resolve the near eye at a small bright reflection within a dark lid.
    // A broad dark patch or an isolated high-contrast edge is insufficient.
    let best=0, eye;
    for (let y=43;y<=63;y++) for(let x=35;x<=63;x++) {
      const surroundings=[read(x-5,y),read(x+5,y),read(x,y-5),read(x,y+5)];
      if (read(x,y)<Math.max(...surroundings)+8) continue;
      const dark=surroundings.reduce((sum,r)=>sum+r,0)/4;
      const glint=read(x,y)-dark;
      const lid=Math.min(read(x-6,y-16),read(x+2,y+16))-dark;
      const score=glint+lid;
      if(glint>=20 && lid>=10 && score>best) { best=score; eye={x,y}; }
    }
    if(!eye || forward-eye.x<26 || tip-eye.y<14) return null;
    const visible=project(eye.x,eye.y);
    const cap=project(forward-9,tip);
    const profileSpan=Math.hypot(visible.x-cap.x,visible.y-cap.y)*1.28;
    if(profileSpan<span*.65 || profileSpan>span*1.5) return null;
    const hidden={x:visible.x+turn*profileSpan,y:visible.y};
    return {
      anchors:{leftEye:turn>0?visible:hidden,rightEye:turn>0?hidden:visible,nose:cap,mouth},
      profile:true,profileSpan,inferred:true,detected:true,
      leftEyeOpacity:Number(turn>0),rightEyeOpacity:Number(turn<0),noseOpacity:1,mouthOpacity:0,
    };
  }

  function recover(source, faces, signal) {
    signal?.throwIfAborted();
    for(const face of faces) {
      if(!face.inferred || face.profile || face.mesh || !(face.confidence>=.9)) continue;
      const fit=sideView(source,face.anchors);
      if(fit) return [fit];
    }
    return [];
  }

  // In a three-quarter view a sparse detector may put the outer eye on
  // the background. Check several independent rows against a patch toward
  // the temple. Avoid making a decision on tiny or strongly tilted crops.
  function eyeOnBackground(source,face) {
    if(face.profile || !face.mesh || face.mesh.length!==478) return null;
    const {leftEye:l,rightEye:r,nose}=face.anchors;
    const across=r.x-l.x, offset=nose.x-(l.x+r.x)/2;
    if(across<18 || Math.abs(offset)<.20*across || Math.abs(l.y-r.y)>.24*across) return null;
    const dir=offset<0?1:-1, key=dir===1?'leftEye':'rightEye', eye=face.anchors[key];
    const zoom=48/across;
    const canvas=document.createElement('canvas');
    canvas.width=56;
    canvas.height=32;
    const ctx=canvas.getContext('2d');
    ctx.setTransform(zoom*dir,0,0,zoom,28-eye.x*zoom*dir,12-eye.y*zoom);
    ctx.drawImage(source,0,0);
    const pixels=ctx.getImageData(0,0,56,32).data;
    let clear=0;
    for(let y=3;y<32;y+=4) {
      const base=4*(y*56+5);
      if(!pixels[base+3]) continue;
      const diff=x=>Math.max(...[0,1,2].map(k=>Math.abs(pixels[base+4*(x-5)+k]-pixels[base+k])));
      if(diff(16)<20 && diff(27)<20 && Math.min(diff(42),diff(49))>32) clear++;
    }
    return clear>=5 ? key : null;
  }

  // Look for a stable outer silhouette in a small upright profile crop.
  // Work in color distance from the local background so a dark wall and
  // bright sky are both usable. Skip textured or interrupted boundaries.
  function align(source,face) {
    const span=face.profileSpan;
    if (!face.profile || !face.noseOpacity || !(span>=16) || !face.mesh) return face;
    const a=face.anchors, sign=face.leftEyeOpacity?1:-1;
    const zoom=80/span;
    const canvas=document.createElement('canvas');
    canvas.width=96;
    canvas.height=128;
    const ctx=canvas.getContext('2d');
    ctx.setTransform(zoom*sign,0,0,zoom,56-a.nose.x*zoom*sign,36-a.nose.y*zoom);
    ctx.drawImage(source,0,0);
    const pixels=ctx.getImageData(0,0,96,128).data;
    function edge(y) {
      if(y<0 || y>=128) return null;
      const row=96*y, bg=4*(row+92);
      if(pixels[bg+3]<255) return null;
      const delta=x=>{
        const i=4*(row+x);
        return Math.max(...[0,1,2].map(k=>Math.abs(pixels[i+k]-pixels[bg+k])));
      };
      if(delta(80)>12 || delta(86)>12) return null;
      for(let x=76;x>=12;x--) {
        if(delta(x)>24 && delta(x-2)>28 && delta(x-4)>25) return x;
      }
      return null;
    }
    const rows=Array.from({length:128},(_,y)=>edge(y));
    const region=rows.slice(22,51);
    const tip=Math.max(...region);
    if (tip<41 || tip>72) return face;
    const peak=region.flatMap((x,i)=>x>=tip-2?[i+22]:[]);
    if(peak.length<3) return face;
    const y=peak[Math.floor(peak.length/2)];
    // A nose protrudes beyond both the bridge and the base. A straight
    // vertical edge or a break between the two is not reliable evidence.
    if (rows.slice(y-15,y+16).filter(Boolean).length<24 ||
        !rows[y-14] || !rows[y+14] || rows[y-14]>tip-3 || rows[y+14]>tip-4) return face;
    const project=(x,y)=>({x:a.nose.x+sign*(x-56)/zoom,y:a.nose.y+(y-36)/zoom});
    const anchors={...a,nose:project(tip-5,y)};
    const lipY=Math.round(36+(a.mouth.y-a.nose.y)*zoom);
    // The seam itself can be as dark as the background. Use the
    // two lip edges around it and ignore isolated breaks in the rim.
    const boundary=y=>{
      const samples=[rows[y-6],rows[y-3],rows[y],rows[y+3],rows[y+6]].filter(Boolean).sort((a,b)=>a-b);
      return samples.length>=3 ? samples[Math.floor(samples.length/2)] : null;
    };
    const upper=boundary(lipY-6),lower=boundary(lipY+6);
    const lip=upper && lower && Math.abs(upper-lower)<14 ? (upper+lower)/2 : boundary(lipY);
    if(lip && face.mouthOpacity && lipY>y+14 && lipY<115 &&
        Math.abs(lip-56-sign*(a.mouth.x-a.nose.x)*zoom)<22) {
      anchors.mouth=project(lip-4,lipY);
    }
    const mesh=window.ClownMesh.warp(face,anchors);
    if(!mesh || mesh===face.mesh) return face;
    for (const index of window.ClownPaint.lipIndices) {
      const p=mesh[index], rim=boundary(Math.round(36+(p.y-a.nose.y)*zoom));
      if(!rim) continue;
      const excess=sign*(p.x-a.nose.x)*zoom+56-rim;
      if(excess>0 && excess<24) p.x-=sign*(excess+1)/zoom;
    }
    return {...face,anchors,mesh};
  }

  // The additional cascade is optional and only requested for unresolved
  // stills and group-sized subjects. A network failure keeps existing fits.
  let profileModel;
  async function search(source,faces,{signal,maxFaces}) {
    const short=Math.min(source.width,source.height);
    if (short<120 || !window.ClownAssets || faces.length && !faces.some(face=>{
      const {leftEye,rightEye}=face.anchors;
      return !face.inkLips && !face.inkEyes && (face.profileSpan || Math.hypot(
        leftEye.x-rightEye.x,leftEye.y-rightEye.y))<.17*short;
    })) return [];
    signal?.throwIfAborted();
    const request=new AbortController();
    const stop=()=>request.abort();
    signal?.addEventListener('abort',stop,{once:true});
    const deadline=setTimeout(stop,1100);
    const active=request.signal, completed=[];
    const find=async()=>{
      const url=name=>window.ClownAssets.url('assets/vision/profile.'+name);
      const api=await import(url('mjs'));
      active.throwIfAborted();
      if (!profileModel) {
        const response=await fetch(url('bin'),{signal:active});
        if (!response.ok) return [];
        profileModel=api.decode(await response.arrayBuffer());
      }
      active.throwIfAborted();
      return api.recover(source,faces,profileModel,active,maxFaces,completed);
    };
    try {
      return await Promise.race([find(),new Promise(resolve=>active.addEventListener('abort',()=>resolve(completed),{once:true}))]);
    } finally {
      clearTimeout(deadline);
      signal?.removeEventListener('abort',stop);
      stop();
      signal?.throwIfAborted();
    }
  }

  window.ClownEdgeProfile={recover,search,align,eyeOnBackground};
})();
