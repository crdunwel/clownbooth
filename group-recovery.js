(() => {
  'use strict';

  const span = ({anchors:{leftEye,rightEye}})=>Math.hypot(rightEye.x-leftEye.x,rightEye.y-leftEye.y);
  const distance = (a,b)=>Math.hypot(a.x-b.x,a.y-b.y);

  function compactProposal(hit, left=0, top=0) {
    const {box,eyes,nose,mouthCorners,confidence} = hit;
    const translate=p=>({...p,x:p.x+left,y:p.y+top});
    const [leftEye,rightEye] = eyes.map(translate).sort((a,b)=>a.x-b.x);
    const [a,b] = mouthCorners;
    const mouth = {x:(a.x+b.x)/2+left,y:(a.y+b.y)/2+top};
    return {anchors:{leftEye,rightEye,nose:translate(nose),mouth},box:translate(box),confidence};
  }

  function sparseProposal(hit) {
    const size = Math.sqrt(hit.area);
    const {x,y} = hit.center;
    const box = {x:x-size/2,y:y-size/2,width:size,height:size};
    return {...hit,box};
  }

  function agrees(candidate, proposal) {
    const a = candidate.anchors, b = proposal.anchors;
    const scale = Math.max(proposal.box.width,proposal.box.height);
    const eyeDistances = [distance(a.leftEye,b.leftEye),distance(a.rightEye,b.rightEye)];
    return Math.min(...eyeDistances) < .20*scale && Math.max(...eyeDistances) < .30*scale &&
      distance(a.nose,b.nose)<.23*scale && distance(a.mouth,b.mouth)<.29*scale;
  }

  function overlaps(a,b) {
    const scale = Math.min(a.box.width,b.box.width);
    return distance(a.anchors.nose,b.anchors.nose)<.27*scale;
  }

  function centeredCrop({box,anchors}) {
    // In an overlap, the independently measured landmarks can frame the face
    // more tightly than the proposal rectangle, which includes nearby people.
    const center = axis => .24*(anchors.leftEye[axis]+anchors.rightEye[axis]+anchors.mouth[axis])+.28*anchors.nose[axis];
    const size = .80*Math.max(box.width,box.height);
    return {x:center('x')-size/2,y:center('y')-size/2,width:size,height:size};
  }

  // YuNet sees a 640px square. Four overlapping tiles give a distant face
  // nearly twice the resolution. Keep all coordinates in source pixels.
  async function tileProposals(source, detector, signal) {
    const {width,height}=source, side=Math.round(.56*Math.max(width,height));
    const offsets=length=>length>side ? [0,length-side] : [0];
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=side;
    const ctx=canvas.getContext('2d');
    const proposals=[];
    for (const top of offsets(height)) for (const left of offsets(width)) {
      signal.throwIfAborted();
      ctx.clearRect(0,0,side,side);
      ctx.drawImage(source,-left,-top);
      const hits=await detector.detect(canvas,signal,{groupTile:true});
      for (const hit of hits) {
        const {box,anchors,confidence}=compactProposal(hit,left,top);
        if (Math.min(box.width,box.height)<15 || Math.max(box.width,box.height)>side*.80) continue;
        if (Object.values(anchors).some(p=>p.x<0 || p.y<0 || p.x>=width || p.y>=height)) continue;
        proposals.push({box,anchors,confidence});
      }
    }
    return proposals.sort((a,b)=>b.confidence-a.confidence);
  }

  // A tile is a search hint only. Require a dense fit in a fresh crop of
  // the original pixels and agreement on individual features. Profiles
  // can have a narrow eye span, so normalize error by the head size.
  function confirmsTile(face,proposal) {
    const size=Math.max(proposal.box.width,proposal.box.height);
    const error=key=>distance(face.anchors[key],proposal.anchors[key])/size;
    const eyeA=error('leftEye'), eyeB=error('rightEye'), nose=error('nose'), mouth=error('mouth');
    return Math.max(eyeA,eyeB)<.20 && nose<.18 && mouth<.22 &&
      eyeA+eyeB+nose+mouth<.50 && span(face)>.07*size;
  }

  // On a profile the two projected eyes can be only a few pixels apart.
  // Compare the full eye-to-mouth footprint before adding another wearer.
  function footprint({anchors:{leftEye,rightEye,mouth}}) {
    const eyes={x:(leftEye.x+rightEye.x)/2,y:(leftEye.y+rightEye.y)/2};
    return {x:(eyes.x+mouth.x)/2,y:(eyes.y+mouth.y)/2,
      size:Math.max(distance(leftEye,rightEye),distance(eyes,mouth))};
  }

  function separateWearer(face,known) {
    const center=footprint(face);
    return known.every(other=>{
      const previous=footprint(other);
      return distance(center,previous)>.82*(center.size+previous.size);
    });
  }

  function zoom(box,factor) {
    const width=box.width*factor,height=box.height*factor;
    return {x:box.x+(box.width-width)/2,y:box.y+(box.height-height)/2,width,height};
  }

  function supportedFeatures(source,fit,proposal,tiles,eyeThreshold=.24) {
    const result=window.ClownPhoto.profileFromMesh(fit,source.width,source.height,true);
    const adjusted=window.ClownEdgeProfile?.align(source,result) ?? result;
    const size=Math.max(proposal.box.width,proposal.box.height);
    // Score repeated landmark support in the original image coordinates.
    // A weak lip or nose should not veto a well-measured visible eye.
    const featureConfidence={};
    for(const [key,point] of Object.entries(adjusted.anchors)) {
      const error=distance(point,proposal.anchors[key])/size;
      featureConfidence[key]=adjusted[key+'Opacity']===0 ? 0 : Math.max(0,1-error/.22);
    }
    // If neither eye can be independently located, even an apparent
    // mouth match can just be a line on a sign or a piece of clothing.
    if(Math.max(featureConfidence.leftEye,featureConfidence.rightEye)<eyeThreshold) return null;
    // A single relaxed-threshold tile with a disputed visible feature
    // is poor evidence. Require an overlapping tile to agree as well.
    const disputed=Object.keys(featureConfidence).some(key=>
      adjusted[key+'Opacity']!==0 && featureConfidence[key]<.24);
    if(tiles && disputed && proposal.confidence<.90 &&
        !tiles.some(other=>other!==proposal && overlaps(proposal,other) && confirmsTile(fit,other))) return null;
    const verified={...adjusted,featureConfidence,fromGroupRecovery:true,tileConfidence:proposal.confidence};
    for(const key of Object.keys(featureConfidence)) {
      if(featureConfidence[key]<.24) verified[key+'Opacity']=0;
    }
    const hidden=window.ClownEdgeProfile?.eyeOnBackground(source,verified);
    if(hidden) {
      verified[hidden+'Opacity']=0;
      featureConfidence[hidden]=0;
    }
    return verified.leftEyeOpacity===0 && verified.rightEyeOpacity===0 ? null : verified;
  }

  async function recover(source, faces, options={}, empty=false) {
    const {proposals=[],loadYuNet,signal,maxFaces=8}=options;
    const short = Math.min(source.width,source.height);
    const measured = faces.filter(face=>face.mesh && !face.inferred && !face.inkEyes && !face.inkLips);
    if (short<100 || (empty ? short<240 : !measured.length) || faces.length>=maxFaces ||
        measured.length===1 && span(measured[0])>.24*short) return [];
    signal?.throwIfAborted();
    const request = new AbortController();
    const abort = ()=>request.abort();
    signal?.addEventListener('abort',abort,{once:true});
    const deadline = setTimeout(abort,1600);
    const completed=[];
    const meshAPI=window.ClownMesh;
    const newFace = face=>![...faces,...completed].some(other=>meshAPI.sameFace(face,other) ||
      distance(face.anchors.nose,other.anchors.nose)<1.35*Math.min(span(face),span(other)) &&
      distance(face.anchors.mouth,other.anchors.mouth)<1.35*Math.min(span(face),span(other)));

    async function scan() {
      let compact=[], detector;
      try {
        detector = await loadYuNet?.();
        request.signal.throwIfAborted();
        if (!empty) compact = (await detector?.detect(source,request.signal) || []).map(hit=>compactProposal(hit));
      } catch { request.signal.throwIfAborted(); }
      const candidates=[];
      const sparse=empty ? [] : proposals.filter(hit=>hit.area>0 && hit.center && hit.confidence>=.88).map(sparseProposal);
      for (const hit of [...compact,...sparse]) {
        const {box,anchors:{nose}}=hit;
        if (Math.min(box.width,box.height)<16 || nose.x<0 || nose.y<0 ||
            nose.x>=source.width || nose.y>=source.height || !newFace(hit) ||
            candidates.some(other=>overlaps(hit,other))) continue;
        candidates.push(hit);
        if (candidates.length>=12) break;
      }
      for (const candidate of candidates) {
        await new Promise(resolve=>setTimeout(resolve,0));
        request.signal.throwIfAborted();
        let fit;
        const views=[[candidate.box,false]];
        const supported = sparse.some(other=>other.confidence>=.97 && overlaps(candidate,other) && agrees(other,candidate));
        if (candidate.confidence>=.94 || supported) {
          const close = centeredCrop(candidate);
          views.push([candidate.box,true],[close,false],[close,true]);
        }
        for (const [box,mirror] of views) {
          const crop=await meshAPI.detectInBox(source,box,request.signal,mirror);
          request.signal.throwIfAborted();
          // A crop can give a useful view of a neighboring proposal in an
          // overlap. The recovered mesh still has to agree with that proposal.
          fit=crop.find(face=>newFace(face) && candidates.some(proposal=>agrees(face,proposal)));
          if (fit) break;
        }
        if (fit) {
          const result = window.ClownPhoto.profileFromMesh(fit,source.width,source.height);
          completed.push({...result,fromGroupRecovery:true});
          if (faces.length+completed.length>=maxFaces) return;
        }
      }

      if (!detector || short<240 || (measured.length===1 && span(measured[0])>.14*short)) return;
      // Reuse only completed tile results if the first fit fails verification.
      const tiles=options.tileCache?.get(source) ?? await tileProposals(source,detector,request.signal);
      options.tileCache?.set(source,tiles);
      const tested=[];
      const tileSide=Math.round(.56*Math.max(source.width,source.height));
      // A textured background can generate many weak hints. Bound the
      // additional landmark calls independently of the wall-clock timeout.
      let budget=36;
      for (const proposal of tiles) {
        // Larger partial heads need the stricter repeated-view pass below.
        if (Math.max(proposal.box.width,proposal.box.height)>.50*tileSide) continue;
        if (!newFace(proposal) || tested.some(other=>overlaps(proposal,other))) continue;
        tested.push(proposal);
        let fit;
        for (const factor of [1,2,1.5,.8]) {
          const view=zoom(proposal.box,factor);
          for (const mirror of [false,true]) {
            if (budget===0) return;
            budget--;
            await new Promise(resolve=>setTimeout(resolve,0));
            request.signal.throwIfAborted();
            const crop=await meshAPI.detectInBox(source,view,request.signal,mirror);
            request.signal.throwIfAborted();
            fit=crop.find(face=>newFace(face) && confirmsTile(face,proposal) &&
              separateWearer(face,[...faces,...completed]));
            if (fit) break;
          }
          if (fit) break;
        }
        if (fit) {
          const verified=supportedFeatures(source,fit,proposal,tiles);
          if (!verified) continue;
          completed.push(verified);
          if (faces.length+completed.length>=maxFaces) return;
        }
      }
    }

    try {
      await Promise.race([scan(),new Promise(resolve=>request.signal.addEventListener('abort',resolve,{once:true}))]);
      signal?.throwIfAborted();
    } catch {
      signal?.throwIfAborted();
    } finally {
      clearTimeout(deadline);
      signal?.removeEventListener('abort',abort);
    }
    return completed;
  }

  // An otherwise blank image needs one confirmed detection at the regular
  // YuNet threshold before weaker neighbors can establish a group.
  async function recoverEmpty(source,options) {
    const faces=await recover(source,[],options,true);
    return faces.length>=2 && faces.some(f=>f.tileConfidence>=.90) ? faces : [];
  }

  async function confirmsWiderView(source,hint,detector,active) {
    const size=Math.max(hint.box.width,hint.box.height);
    const frame=zoom(hint.box,3.5);
    const side=Math.max(frame.width,frame.height);
    const x=frame.x+(frame.width-side)/2,y=frame.y+(frame.height-side)/2;
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=320;
    canvas.getContext('2d').drawImage(source,x,y,side,side,0,0,320,320);
    const zoomed=await detector.detect(canvas,active,{groupTile:true});
    active.throwIfAborted();
    return zoomed.some(hit=>{
      const other=compactProposal(hit);
      const errors=Object.keys(hint.anchors).map(k=>{
        const p=other.anchors[k];
        return distance(hint.anchors[k],{x:x+p.x*side/320,y:y+p.y*side/320})/size;
      });
      return Math.max(...errors)<.15 && errors.reduce((a,b)=>a+b,0)<.36;
    });
  }

  // A turned head is often apparent only in a wider view. Revisit the
  // unclaimed hints after the regular fits, without changing their priority.
  // Require both a repeatable mesh and YuNet support at a different scale.
  async function review(source,faces,{signal,maxFaces,loadYuNet,tileCache}) {
    const short=Math.min(source.width,source.height);
    if (short<150 || faces.length>=maxFaces || !loadYuNet ||
        faces.length===1 && span(faces[0])>.24*short) return [];
    signal?.throwIfAborted();
    const request=new AbortController(), active=request.signal;
    const stop=()=>request.abort();
    signal?.addEventListener('abort',stop,{once:true});
    const timer=setTimeout(stop,700), extra=[];
    const known=[...faces];
    const available=face=>separateWearer(face,known) && !known.some(other=>
      window.ClownMesh.sameFace(face,other) || overlapsFace(face,other));
    function overlapsFace(a,b) {
      // Ignore small apparent faces inside the same person's head.
      const left=footprint(a),right=footprint(b);
      return distance(left,right)<1.12*Math.max(left.size,right.size);
    }
    async function run() {
      const detector=await loadYuNet();
      active.throwIfAborted();
      if(!detector) return;
      const hits=await detector.detect(source,active,{groupTile:true});
      active.throwIfAborted();
      const candidates=hits.map(hit=>compactProposal(hit)).concat(tileCache?.get(source)||[])
        .filter(p=>Math.min(p.box.width,p.box.height)>=15 && available(p))
        .sort((a,b)=>b.confidence-a.confidence);
      const tried=[];
      let budget=24, checks=5;
      for(const hint of candidates) {
        if (!available(hint) || tried.some(other=>overlaps(hint,other))) continue;
        tried.push(hint);
        const size=Math.max(hint.box.width,hint.box.height);
        const support=candidates.filter(other=>overlaps(hint,other) && confirmsTile(hint,other));
        const repeated=support.length>=2;
        const strong=support.filter(other=>other.confidence>=.87).length>=3;
        let first,repeat;
        for(const factor of [1,1.5,2,2.7]) {
          for(const mirror of [false,true]) {
            if(budget--<=0) return;
            active.throwIfAborted();
            const crop=await window.ClownMesh.detectInBox(source,zoom(hint.box,factor),active,mirror);
            active.throwIfAborted();
            const fit=crop.find(f=>available(f) && confirmsTile(f,hint));
            if (!fit) continue;
            if(first && Object.keys(first.anchors).every(k=>
                distance(first.anchors[k],fit.anchors[k])<.10*size)) {
              repeat=true;
              break;
            }
            first ??= fit;
          }
          if(repeat) break;
        }
        if(!repeat) continue;
        const aligned=window.ClownPhoto.profileFromMesh(first,source.width,source.height,true);
        if(!faces.length) {
          // With no other known person, require either corroboration from
          // neighboring tiles or a well-supported side view.
          if(!repeated && !(aligned.profile && hint.confidence>=.85)) continue;
        }
        if(!strong) {
          if(checks--<=0) return;
          if(!await confirmsWiderView(source,hint,detector,active)) continue;
        }
        const verified=supportedFeatures(source,aligned,hint,null,.34);
        if(!verified) continue;
        // An isolated side view can put the projected lips on an occluder.
        // Wait for independent support across the original tiles before
        // showing mouth paint. The point is still editable in Tools.
        if (verified.profile && !repeated) {
          verified.mouthOpacity=0;
          verified.featureConfidence.mouth=0;
        }
        extra.push(verified);
        known.push(verified);
        if(known.length>=maxFaces) return;
      }
    }
    try {
      await Promise.race([run(),new Promise(resolve=>active.addEventListener('abort',resolve,{once:true}))]);
      signal?.throwIfAborted();
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort',stop);
      stop();
    }
    return extra;
  }

  // Reuse the completed full-photo pass. A tile boundary may hide
  // the nose or chin and shift the projected eye off the face.
  // Compressed inter-eye distance plus an offset nose indicates a large turn.
  function profileHints(faces,proposals) {
    const result=[];
    for(const hint of proposals) {
      const {anchors:{leftEye,rightEye,nose},box:{height,width},confidence}=hint;
      const offset=nose.x-(leftEye.x+rightEye.x)/2;
      if (height<38 || width<22 || confidence<.70 || Math.abs(offset)<.072*height ||
          distance(leftEye,rightEye)>.225*height || !separateWearer(hint,faces)) continue;
      result.push({...hint,turn:Math.sign(offset)});
    }
    return result.sort((a,b)=>b.confidence-a.confidence);
  }

  let pointModel;
  async function profiles(source,faces,{signal,maxFaces},hits) {
    if (!window.ClownAssets || faces.length>=maxFaces) return [];
    const hints=profileHints(faces,hits.map(hit=>compactProposal(hit)));
    if (!hints.length) return [];
    signal?.throwIfAborted();
    const url=ext=>window.ClownAssets.url('assets/vision/profile-points.'+ext);
    const controller=new AbortController();
    const stop=()=>controller.abort();
    signal?.addEventListener('abort',stop,{once:true});
    const timeout=setTimeout(stop,900);
    async function check() {
      const api=await import(url('mjs'));
      controller.signal.throwIfAborted();
      if(!pointModel) {
        const files=[url('bin'),window.ClownAssets.url('assets/vision/profile-local.bin')];
        pointModel=await Promise.all(files.map(async (path,i)=>{
          const response=await fetch(path,{signal:controller.signal});
          if (!response.ok) throw Error('Profile weights unavailable');
          return api.decode(await response.arrayBuffer(),i===1);
        }));
      }
      return api.recover(source,faces,hints,pointModel,controller.signal,maxFaces);
    }
    try {
      const expired=new Promise(resolve=>controller.signal.addEventListener('abort',()=>resolve([]),{once:true}));
      return await Promise.race([check(),expired]);
    } finally {
      clearTimeout(timeout);
      stop();
      signal?.removeEventListener('abort',stop);
      signal?.throwIfAborted();
    }
  }

  window.ClownGroupRecovery={review,recover,recoverEmpty,separateWearer,profiles,profileHints};
})();
