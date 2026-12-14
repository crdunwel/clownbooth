(() => {
  'use strict';

  const distance=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y);
  const spanOf=f=>f.profileSpan||distance(f.anchors.leftEye,f.anchors.rightEye);

  // A displaced nose, competing heads, unequal eye patches or an unusually
  // bright mouth warrant a closer look. Never use absolute skin colors.
  function priority(ctx,source,face,span) {
    const {leftEye:l,rightEye:r,nose,mouth}=face.anchors;
    if (face.fromProfilePoints) return 4;
    if (face.profile) return 0;
    // A photograph recovered from sparse landmarks has no measured skin
    // outline to constrain the paint. Verify it before trusting all marks.
    if (face.inferred && !face.mesh && face.mouthOpacity!==0) return 3;
    const dx=r.x-l.x,dy=r.y-l.y;
    if (Math.abs((nose.x-(l.x+r.x)/2)*dx+(nose.y-(l.y+r.y)/2)*dy)>.45*span*span) return 3;
    const k=40/(span*span);
    ctx.resetTransform();
    ctx.clearRect(0,0,96,96);
    ctx.setTransform(k*dx,-k*dy,k*dy,k*dx,28-k*(l.x*dx+l.y*dy),24-k*(l.y*dx-l.x*dy));
    ctx.drawImage(source,0,0);
    const image=ctx.getImageData(0,0,96,96).data;
    function patch(x,y) {
      let sum=0,sq=0;
      for (let i=-7;i<=7;i++) for(let j=-7;j<=7;j++) {
        const p=4*(96*(y+i)+x+j);
        const v=(image[p]+2*image[p+1]+image[p+2])/4;
        sum+=v;
        sq+=v*v;
      }
      return {mean:sum/225,std:Math.sqrt(Math.max(0,sq/225-(sum/225)**2))};
    }
    const a=patch(28,24), b=patch(68,24);
    const x=Math.round(28+k*((mouth.x-l.x)*dx+(mouth.y-l.y)*dy));
    const y=Math.round(24+k*((mouth.y-l.y)*dx-(mouth.x-l.x)*dy));
    if (x>=8 && x<=87 && y>=20 && y<=87) {
      const lip=patch(x,y), above=patch(x,y-11);
      const compressed=distance(nose,mouth)<.4*span && lip.mean>1.3*Math.max(a.mean,b.mean) && lip.mean>.94*above.mean;
      if(compressed || lip.mean>above.mean*1.035 && lip.mean>Math.min(a.mean,b.mean)) return 2;
    }
    if (Math.min(a.mean,b.mean)<.63*Math.max(a.mean,b.mean) ||
        Math.min(a.std,b.std)<.57*Math.max(a.std,b.std)) return 1;
    return 0;
  }

  function plans(source,faces) {
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=96;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    const result=[];
    for(const face of faces) {
      const span=spanOf(face);
      if (span<30 || !face.fromProfilePoints && face.mesh?.length!==478 && !face.inferred ||
          face.inkEyes?.some(Boolean) || face.inkLips) continue;
      const {leftEye:l,rightEye:r,nose,mouth}=face.anchors;
      const rival=faces.find(other=>{
        if (other===face || other.mesh?.length!==478 || other.profile) return false;
        const size=spanOf(other);
        if (size<.65*span || size>2.5*span) return false;
        const near=Math.min(...[l,r,nose,mouth].flatMap(p=>Object.values(other.anchors).map(q=>distance(p,q))));
        return near<.64*Math.max(size,span);
      });
      const score=rival ? 5 : priority(ctx,source,face,span);
      if(!score) continue;
      const eye=face.profile ? (face.leftEyeOpacity?l:r) : {x:(l.x+r.x)/2,y:(l.y+r.y)/2};
      const side=span*6.5;
      result.push({score,face,rival,span,box:{x:eye.x-side/2,y:eye.y+.4*span-side/2,side}});
    }
    return result.sort((a,b)=>b.score-a.score || b.span-a.span).slice(0,2);
  }

  let engine;
  async function protect(source,faces,signal) {
    if(!faces.length || !window.ClownAssets || !window.ClownVision) return;
    const tasks=plans(source,faces);
    if(!tasks.length) return;
    const url=ext=>window.ClownAssets.url('assets/vision/surface.'+ext);
    const request=new AbortController();
    const stop=()=>request.abort();
    signal?.throwIfAborted();
    signal?.addEventListener('abort',stop,{once:true});
    const timer=setTimeout(stop,4000);
    async function run() {
      const api=await import(url('mjs'));
      request.signal.throwIfAborted();
      if(!engine) engine=api.load(url('bin'),request.signal).catch(e=>{engine=undefined;throw e;});
      const model=await engine;
      for(const task of tasks) {
        await new Promise(resolve=>setTimeout(resolve,0));
        request.signal.throwIfAborted();
        const occlusion=api.inspect(model,source,task);
        if(occlusion) task.face.occlusion=occlusion;
      }
    }
    try {
      const expired=new Promise(resolve=>request.signal.addEventListener('abort',resolve,{once:true}));
      await Promise.race([run(),expired]);
    } finally {
      clearTimeout(timer);
      stop();
      signal?.removeEventListener('abort',stop);
      signal?.throwIfAborted();
    }
  }

  window.ClownOcclusion={protect};
})();
