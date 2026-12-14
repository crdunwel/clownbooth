(() => {
  'use strict';

  const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  const span=f=>f.profileSpan || distance(f.anchors.leftEye,f.anchors.rightEye);

  // Keep the anatomical eye order from the upright view, even if the
  // screen positions become reversed on a sideways or upside-down portrait.
  function toSource(face,angle,width,height) {
    const project=({x,y,...extra})=>{
      if(angle===90) return {...extra,x:y,y:height-x};
      if(angle===-90) return {...extra,x:width-y,y:x};
      return {...extra,x:width-x,y:height-y};
    };
    return {...face,pose:null,mesh:face.mesh.map(project),scanRotation:angle,
      anchors:Object.fromEntries(Object.entries(face.anchors).map(([k,p])=>[k,project(p)]))};
  }

  // A rotated box only locates a candidate. Require two crops to reproduce
  // all visible landmarks. Compare profile fits on the visible side alone.
  function agrees(f,g) {
    if(!!f.profile!==!!g.profile || f.profile && f.leftEyeOpacity!==g.leftEyeOpacity) return false;
    const size=span(f);
    return Math.abs(size-span(g))<.12*size && Object.keys(f.anchors).every(k=>
      f[k+'Opacity']===0 || distance(f.anchors[k],g.anchors[k])<.12*size);
  }

  function compatible(face,hit,angle,canvas) {
    const {leftEye:l,rightEye:r,nose,mouth}=face.anchors;
    const size=Math.max(hit.box.width,hit.box.height);
    if(span(face)<.20*size || span(face)>.56*size) return false;
    const [a,b]=hit.eyes.slice().sort((p,q)=>p.x-q.x);
    const [c,d]=hit.mouthCorners;
    const eye=Math.min(distance(l,a),distance(r,b));
    const lip=distance(mouth,{x:(c.x+d.x)/2,y:(c.y+d.y)/2});
    if(eye>.14*size || distance(nose,hit.nose)>.26*size || lip>.25*size) return false;
    const roll=Math.atan2(r.y-l.y,r.x-l.x);
    if(Math.abs(roll)>.88 || Math.abs(roll-angle*Math.PI/180)<1.05) return false;
    return Object.entries(face.anchors).every(([k,p])=>face[k+'Opacity']===0 ||
      p.x>=0 && p.x<canvas.width && p.y>=0 && p.y<canvas.height);
  }

  async function search(source,faces,{signal,loadYuNet,maxFaces}) {
    const {width,height}=source, short=Math.min(width,height);
    signal?.throwIfAborted();
    if(short<160 || faces.length>=maxFaces || faces.length && !faces.some(f=>span(f)<.14*short)) return [];
    const detector=await loadYuNet?.();
    if(!detector) return [];
    const canvas=document.createElement('canvas');
    const ctx=canvas.getContext('2d');
    const added=[], known=faces.slice();
    const stop=performance.now()+650;
    let budget=12;
    for(const angle of [90,-90,180]) {
      signal?.throwIfAborted();
      if(performance.now()>=stop || budget<=0) break;
      canvas.width=angle===180 ? width : height;
      canvas.height=angle===180 ? height : width;
      ctx.translate(canvas.width/2,canvas.height/2);
      ctx.rotate(angle*Math.PI/180);
      ctx.drawImage(source,-width/2,-height/2);
      const hits=await detector.detect(canvas,signal,{groupTile:true});
      signal?.throwIfAborted();
      for(const hit of hits) {
        const b=hit.box;
        if(Math.min(b.width,b.height)<28 || hit.confidence<.81) continue;
        let fit;
        const seen=[];
        for(const [factor,mirror] of [[1,false],[1.6,true],[2,false]]) {
          signal?.throwIfAborted();
          if(performance.now()>=stop || budget--<=0) return added;
          const box={x:b.x+.5*b.width*(1-factor),y:b.y+.5*b.height*(1-factor),width:b.width*factor,height:b.height*factor};
          const raw=await window.ClownMesh.detectInBox(canvas,box,signal,mirror);
          for(const f of raw) {
            const candidate=window.ClownPhoto.profileFromMesh(f,canvas.width,canvas.height,true);
            if(!compatible(candidate,hit,angle,canvas)) continue;
            // Profiles sometimes disappear in the mirror. Verify them on
            // two scales, while frontal views also require a reflection.
            const other=seen.find(v=>(candidate.profile || v.mirror!==mirror) && agrees(v.face,candidate));
            if(other) { fit=other.face; break; }
            seen.push({face:candidate,mirror});
          }
          if(fit) break;
        }
        if(!fit) continue;
        const result=toSource(fit,angle,width,height);
        if(!window.ClownGroupRecovery.separateWearer(result,known) ||
            known.some(f=>window.ClownMesh.sameFace(f,result))) continue;
        added.push(result);
        known.push(result);
        if(known.length>=maxFaces) return added;
      }
    }
    signal?.throwIfAborted();
    return added;
  }

  window.ClownRotatedStill={search};
})();
