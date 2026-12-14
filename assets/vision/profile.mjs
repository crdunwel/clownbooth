// Evaluate the 20×20 OpenCV profile classifier on a pyramid of image sizes.
// A stage contains a count, threshold, and 27 bytes per decision stump.
// See PROFILE-LICENSE.txt and detector/pack-profile.py for the format.
export function decode(buffer) {
  const stages=[], view=new DataView(buffer);
  for(let p=0;p<buffer.byteLength;) {
    const count=view.getUint32(p,true), threshold=view.getFloat32(p+4,true);
    p+=8;
    const trees=[];
    for(let i=0;i<count;i++,p+=27) {
      trees.push({cut:view.getFloat32(p,true),below:view.getFloat32(p+4,true),
        above:view.getFloat32(p+8,true),rects:new Int8Array(buffer,p+12,15)});
    }
    stages.push({threshold,trees});
  }
  if(stages.length!==26) throw Error('Invalid profile detector');
  return stages;
}

function integral(rgba,w,h,mirror) {
  const stride=w+1;
  const sums=new Int32Array(stride*(h+1)), squares=new Float64Array(sums.length);
  for(let y=0;y<h;y++) {
    let row=0, sq=0, i=4*(y*w+(mirror?w-1:0)), p=(y+1)*stride+1;
    for(let x=0;x<w;x++,i+=mirror?-4:4,p++) {
      const gray=(77*rgba[i]+150*rgba[i+1]+29*rgba[i+2]+128)>>8;
      row+=gray;
      sq+=gray*gray;
      sums[p]=sums[p-stride]+row;
      squares[p]=squares[p-stride]+sq;
    }
  }
  return {sums,squares};
}

function block(s,i,w,h) { return s[i]-s[i+w]-s[i+h]+s[i+w+h]; }

function feature(s,base,stride,r,j) {
  return r[j+4]*block(s,base+r[j]+r[j+1]*stride,r[j+2],r[j+3]*stride);
}

function matches(s,q,base,stride,stages) {
  const start=base+stride+1;
  const sum=block(s,start,18,18*stride);
  const norm=Math.sqrt(324*block(q,start,18,18*stride)-sum*sum);
  if(norm<3240) return false;
  for(let k=0;k<stages.length;k++) {
    const {trees,threshold}=stages[k];
    let total=0;
    for(let j=0;j<trees.length;j++) {
      const t=trees[j], r=t.rects;
      const value=feature(s,base,stride,r,0)+feature(s,base,stride,r,5)+(r[14]?feature(s,base,stride,r,10):0);
      total+=value<t.cut*norm ? t.below : t.above;
    }
    if(total<threshold-1e-5) return false;
  }
  return true;
}

async function search(source,stages,signal,maxSide=320) {
  const {width,height}=source;
  const canvas=document.createElement('canvas');
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  const clusters=[];
  let lastYield=performance.now();
  for(let scale=Math.max(1,Math.max(width,height)/maxSide);scale*20<=Math.min(width,height);scale*=1.12) {
    signal?.throwIfAborted();
    const w=canvas.width=Math.round(width/scale), h=canvas.height=Math.round(height/scale);
    ctx.drawImage(source,0,0,w,h);
    const rgba=ctx.getImageData(0,0,w,h).data;
    for(const mirror of [false,true]) {
      const {sums,squares}=integral(rgba,w,h,mirror);
      // Keep the UI responsive even on devices without a GPU.
      for(let y=0;y<=h-20;y+=2) {
        if(performance.now()-lastYield>14) {
          await new Promise(resolve=>setTimeout(resolve,0));
          signal.throwIfAborted();
          lastYield=performance.now();
        }
        for(let x=0;x<=w-20;x+=2) {
          if(!matches(sums,squares,y*(w+1)+x,w+1,stages)) continue;
          const cx=(mirror?w-x-10:x+10)*width/w, cy=(y+10)*height/h, size=20*height/h;
          const group=clusters.find(p=>p.mirror===mirror && size<1.55*p.size &&
            Math.abs(cx-p.cx)<.20*p.size && Math.abs(cy-p.cy)<.20*p.size);
          if(!group) clusters.push({cx,cy,size,mirror,votes:1});
          else {
            group.votes++;
            group.cx+=(cx-group.cx)/group.votes;
            group.cy+=(cy-group.cy)/group.votes;
            group.size+=(size-group.size)/group.votes;
          }
        }
      }
    }
  }
  return clusters.sort((a,b)=>b.votes-a.votes);
}

const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
function extent({anchors:a,profileSpan}) {
  return Math.max(profileSpan||0,distance(a.leftEye,a.rightEye),
    .8*Math.min(distance(a.leftEye,a.mouth),distance(a.rightEye,a.mouth)));
}

// Verify each feature independently against a second framing. The detector
// supplies a direction and scale, never paint coordinates. Keep a coherent
// mesh from one view instead of averaging unrelated portions of two faces.
export function agree(f,g,hint,source) {
  const a=f.anchors, b=g.anchors, span=extent(f);
  const turn=hint.mirror ? 1 : -1;
  const near=turn>0?'leftEye':'rightEye', far=turn>0?'rightEye':'leftEye';
  const turned=f.profile || g.profile;
  if (span<.16*hint.size || span>.55*hint.size || Math.abs(extent(g)-span)>.23*span ||
      distance(a.nose,{x:hint.cx,y:hint.cy})>.45*hint.size ||
      (turned && (!f.profile || !g.profile || !f[near+'Opacity'] || !g[near+'Opacity'] ||
        (a.nose.x-a[near].x)*turn<.2*span || a.nose.y<a[near].y+.12*span)) ||
      (!turned && (a.nose.x-(a.leftEye.x+a.rightEye.x)/2)*turn<-.16*span)) return null;

  const scores={};
  for(const key of [near,far,'nose','mouth']) {
    const p=a[key];
    const onScreen=p.x>=0 && p.x<source.width && p.y>=0 && p.y<source.height;
    const visible=onScreen && (f[key+'Opacity']??1)>0 && (g[key+'Opacity']??1)>0;
    // These scores reflect repeatability, not a calibrated probability.
    scores[key]=visible ? Math.max(0,1-distance(p,b[key])/(.34*span)) : 0;
  }
  if (scores[near]<.5 || scores.nose<.4 && scores.mouth<.5 ||
      !turned && (scores[far]<.5 || scores.nose<.5 || scores.mouth<.5)) return null;
  return {...f,featureConfidence:scores,fromProfileSearch:true,
    [near+'Opacity']:1,[far+'Opacity']:Number(!turned),
    noseOpacity:Number(scores.nose>=.4), mouthOpacity:Number(scores.mouth>=.5)};
}

// A profile hint can also land on a frontal face in a group. In that
// case the pose has no support from this classifier. Require a mirrored
// confirmation and an eye socket darker than the intervening bridge.
export function eyeEvidence(source,{leftEye,rightEye}) {
  const dx=rightEye.x-leftEye.x, dy=rightEye.y-leftEye.y;
  if(Math.abs(dy)>.65*dx) return false;
  const canvas=document.createElement('canvas');
  canvas.width=36;
  canvas.height=6;
  const ctx=canvas.getContext('2d');
  const k=30/(dx*dx+dy*dy);
  ctx.setTransform(dx*k,-dy*k,dy*k,dx*k,3-k*(leftEye.x*dx+leftEye.y*dy),3+k*(leftEye.x*dy-leftEye.y*dx));
  ctx.drawImage(source,0,0);
  const data=ctx.getImageData(0,0,36,6).data;
  function brightness(x0) {
    let sum=0;
    for(let y=0;y<6;y++) for(let x=x0;x<x0+6;x++) {
      const i=(y*36+x)*4;
      sum+=data[i]+2*data[i+1]+data[i+2];
    }
    return sum/144;
  }
  return brightness(15)>5+Math.min(brightness(0),brightness(30));
}

export async function recover(source,faces,stages,signal,maxFaces,extra=[]) {
  signal.throwIfAborted();
  if(faces.length>=maxFaces) return extra;
  const hints=await search(source,stages,signal);
  // The far eye can almost coincide with the near eye on profiles.
  // Include the vertical extent before accepting any nearby proposal.
  const known=[...faces];
  const available=p=>known.every(f=>distance(f.anchors.nose,{x:p.cx,y:p.cy})>Math.max(.50*p.size,1.40*extent(f)));
  let budget=32;
  for(const hint of hints) {
    if(!available(hint) || !faces.length && hint.votes<2) continue;
    const {cx,cy,size}=hint, direction=hint.mirror?1:-1;
    const views=[];
    let accepted;
    // Check a head-centered crop, a slightly wider crop, and a view
    // centered toward the nose when the visible features hug one edge.
    const crops=[[1,0],[1.6,0],[1.6,.16]];
    for(let index=0;index<crops.length;index++) {
      const [scale,shift]=crops[index];
      const side=size*scale;
      const box={x:cx-side/2+shift*size*direction,y:cy-side/2+shift*size/2,width:side,height:side};
      for(const mirror of [true,false]) {
        if(budget===0) return extra;
        budget--;
        await new Promise(resolve=>setTimeout(resolve,0));
        signal.throwIfAborted();
        const crop=await window.ClownMesh.detectInBox(source,box,signal,mirror);
        signal.throwIfAborted();
        const eligible=crop.map(face=>window.ClownPhoto.profileFromMesh(face,source.width,source.height))
          .filter(f=>(faces.length || f.profile) && window.ClownGroupRecovery.separateWearer(f,known));
        for(const f of eligible) {
          for(const earlier of views) {
            if(!f.profile && mirror===earlier.mirror) continue;
            const pair=agree(earlier.face,f,hint,source);
            if(!pair || !pair.profile && !eyeEvidence(source,pair.anchors)) continue;
            accepted=window.ClownEdgeProfile.align(source,pair);
            break;
          }
          if(accepted) break;
        }
        if(accepted) break;
        // Only eligible faces from different crops can support one another.
        for(const face of eligible) views.push({face,mirror});
      }
      if(accepted) break;
      if(index===2) {
        if(views.length || hint.votes>1) crops.push([.8,0],[1.25,0],[2.25,0]);
        else if(size>=.20*Math.min(source.width,source.height)) {
          // Resampling the same tight profile varies between browser engines.
          // Bracket the larger crop once, within the existing 32-call limit.
          crops.push([1.5,.16],[1.7,.08]);
        }
      }
    }
    if(!accepted) continue;
    extra.push(accepted);
    known.push(accepted);
    if(known.length>=maxFaces) break;
  }
  return extra;
}
