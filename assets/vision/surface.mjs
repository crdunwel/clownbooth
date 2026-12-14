// MediaPipe Selfie Multiclass. See THIRD-PARTY.txt and detector/pack-surface.py.
// Small tensors and the complete TFLite graph are stored verbatim. Larger
// float tensors use 5-bit indices with a binary16 scale for every 64 values.
export function unpack(buffer) {
  const input=new Uint8Array(buffer), view=new DataView(buffer);
  if(input.length!==3027325 || view.getUint32(0)!==0x43534d31 ||
      view.getUint32(4,true)!==16371837 || view.getUint32(12,true)!==5) throw Error('Invalid surface model');
  const out=new Uint8Array(view.getUint32(4,true));
  const table=new Float32Array(buffer,16,32);
  let pos=144, dest=0;
  for(let i=0;i<view.getUint32(8,true);i++) {
    const start=view.getUint32(pos,true), count=view.getUint32(pos+4,true);
    if(start<dest || count%256 || start+count>out.length) throw Error('Invalid surface tensor');
    pos+=8;
    out.set(input.subarray(pos,pos+start-dest),dest);
    pos+=start-dest;
    const tensor=new Float32Array(out.buffer,start,count/4);
    for(let j=0;j<tensor.length;j+=64) {
      const bits=view.getUint16(pos,true), exp=bits>>>10;
      const scale=exp ? (1024+(bits&1023))*2**(exp-25) : bits*2**-24;
      pos+=2;
      let word=0, left=0;
      for(let k=0;k<64;k++) {
        if(left<5) { word|=input[pos++]<<left;left+=8; }
        tensor[j+k]=table[word&31]*scale;
        word>>>=5;
        left-=5;
      }
    }
    dest=start+count;
  }
  if(input.length-pos!==out.length-dest) throw Error('Incomplete surface weights');
  out.set(input.subarray(pos),dest);
  return out;
}

export async function load(url,signal) {
  const response=await fetch(url,{signal});
  if(!response.ok) throw Error('Surface model unavailable');
  const modelAssetBuffer=unpack(await response.arrayBuffer());
  signal.throwIfAborted();
  return window.ClownVision.create((sdk,fileset)=>sdk.ImageSegmenter.createFromOptions(fileset,{
    baseOptions:{modelAssetBuffer,delegate:'CPU'},runningMode:'IMAGE',
    outputCategoryMask:true,outputConfidenceMasks:false
  }));
}

const size=256;
const hair=1, body=2, skin=3;
const features=['leftEye','rightEye','nose','mouth'];
const outline=[10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,
  152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109];

function support(ids,p,radius) {
  const votes=[0,0,0,0,0,0];
  let count=0;
  for(let y=Math.max(0,Math.floor(p.y-radius));y<=Math.min(size-1,p.y+radius);y++) {
    for(let x=Math.max(0,Math.floor(p.x-radius));x<=Math.min(size-1,p.x+radius);x++) {
      if ((x-p.x)**2+(y-p.y)**2>radius**2) continue;
      count++;
      votes[ids[y*size+x]]++;
    }
  }
  return votes.map(n=>n/Math.max(count,1));
}

// Only act on intrusions at a paint site. A collar below the chin and
// hair around the outside of the face are expected in ordinary portraits.
export function identify(ids,points,face,unit) {
  const active=features.filter(k=>(face[k+'Opacity']??1)>0);
  const near=face.leftEyeOpacity ? 'leftEye':'rightEye';
  const core={}, around={};
  for(const k of features) {
    core[k]=support(ids,points[k],.17*unit);
    around[k]=support(ids,points[k],.36*unit);
  }
  if (!active.some(k=>core[k][skin]>.65)) return null;
  const fringe=face.fromProfilePoints && around[near][hair]>.12;
  const hairMask=fringe || active.some(k=>core[k][hair]>.48);
  const handMask=active.some(k=>core[k][body]>.36);
  const handAcrossEye=face.fromProfilePoints && around[near][body]>.22 &&
    around.mouth[body]>.45 && core.nose[skin]>.75;
  const contour=face.fromProfilePoints && active.includes('nose') &&
    core.nose[skin]>.2 && core.nose[skin]<.96 && around.nose[skin]>.25;
  const hidden={};
  for(const k of active) {
    // Clip partial coverage to the mask, leaving a visible inner lid
    // or the corner of a smile intact.
    if(core[k][hair]>.82 || core[k][body]>.80 && (k!=='mouth' || core.nose[body]>.35 || around.mouth[body]>.86)) hidden[k]=true;
  }
  if (core.nose[hair]>.72 && core.mouth[hair]>.35) hidden.mouth=true;
  if(core.nose[body]>.60 && core.mouth[body]>.90) hidden.nose=true;
  if(handAcrossEye) hidden[near]=true;
  if (!hairMask && !handMask && !contour && !handAcrossEye || active.every(k=>hidden[k])) return null;
  return {hairMask,handMask:handMask||handAcrossEye,contour,hidden};
}

function erase(mask,box,hidden,span) {
  return (layer,edits,anchors)=>{
    layer.save();
    // An explicit Show in the editor overrides the automatic mask locally.
    for(const k of Object.keys(hidden)) if (!edits[k]) {
      const restore=new Path2D();
      restore.rect(box.x,box.y,box.side,box.side);
      const radius=span*(k==='nose'?.32:.72);
      restore.moveTo(anchors[k].x+radius,anchors[k].y);
      restore.arc(anchors[k].x,anchors[k].y,radius,0,Math.PI*2);
      layer.clip(restore,'evenodd');
    }
    layer.globalAlpha=1;
    layer.globalCompositeOperation='destination-out';
    layer.drawImage(mask,box.x,box.y,box.side,box.side);
    layer.restore();
  };
}

// A partial label through a feature can indicate either a thin obstruction
// or a coarse segmentation boundary. Resolve ambiguous regions with a tighter
// crop, only when two different scales agree there is an obstruction.
function review(ids,points,unit,face) {
  const {leftEye:l,rightEye:r,nose,mouth}=points;
  // A shadowed socket, dark lenses and a strongly lit profile can be
  // mistaken for a hand or hair. Ask for the same obstruction at the same
  // landmark after reframing before removing an otherwise isolated feature.
  const confirm=[];
  const lower=support(ids,mouth,.17*unit)[body];
  for (const k of ['leftEye','rightEye','nose']) {
    if (face[k+'Opacity']===0) continue;
    const patch=support(ids,points[k],.17*unit);
    if (patch[body]>(face.profile ? .36 : .80) && lower<.36) confirm.push([k,body]);
    if (!face.profile && k!=='nose' && patch[hair]>.48) confirm.push([k,hair]);
  }
  // A disconnected lower-face label can be a cast shadow. Require a
  // second observation when the nose is clear but an eye is ambiguous.
  if (!face.profile && lower>.36 && support(ids,nose,.17*unit)[body]<.36 &&
      [l,r].some(p=>support(ids,p,.17*unit)[skin]<.65)) confirm.push(['mouth',body]);
  if(face.profile) return confirm.length ? {confirm} : null;
  const dx=r.x-l.x,dy=r.y-l.y;
  const yaw=((nose.x-l.x)*dx+(nose.y-l.y)*dy)/(unit*unit)-.5;
  const far=yaw<0 ? l:r;
  const uncertainEye=[l,r].some(p=>{
    const frac=support(ids,p,.17*unit)[hair];
    return frac>.4 && frac<.8;
  });
  const atEdge=Math.abs(yaw)>.45 && support(ids,far,.36*unit)[0]>.15 &&
    support(ids,nose,.17*unit)[body]>.18;
  const split=Math.abs(yaw)>.45 && support(ids,mouth,.17*unit)[hair]>.30;
  if(uncertainEye || atEdge || split || confirm.length)
    return {confirm,refine:uncertainEye||atEdge||split,atEdge,split,far:yaw<0?'leftEye':'rightEye'};
}

export function inspect(model,source,{face,rival,span,box},detail=null) {
  const mask=document.createElement('canvas');
  mask.width=mask.height=size;
  const ctx=mask.getContext('2d',{willReadFrequently:true});
  const scale=size/box.side, unit=span*scale;
  ctx.setTransform(scale,0,0,scale,-box.x*scale,-box.y*scale);
  ctx.drawImage(source,0,0);
  ctx.resetTransform();
  const project=p=>({x:(p.x-box.x)*scale,y:(p.y-box.y)*scale});
  const points=Object.fromEntries(features.map(k=>[k,project(face.anchors[k])]));
  const result=model.segment(mask);
  let ids;
  try { ids=result.categoryMask.getAsUint8Array().slice(); }
  finally { result.categoryMask.close(); }
  if(detail) {
    for(const [k,label] of detail.confirm) {
      if(support(ids,points[k],.17*unit)[label]<.45) {
        detail.disagreed=true;
        return null;
      }
    }
    if(!detail.refine) return null;
  } else {
    const check=review(ids,points,unit,face);
    if(check) {
      const side=span*4.2, inset=(box.side-side)/2;
      const close=inspect(model,source,{face,rival,span,
        box:{x:box.x+inset,y:box.y+inset,side}},check);
      if(close || check.disagreed) return close;
    }
  }
  const protection=identify(ids,points,face,unit);
  // A small, shadowed profile can get competing labels on the same
  // patch. Preserve the existing fit if neither obstruction is decisive.
  if (face.profile && protection?.hairMask && protection.handMask &&
      !Object.keys(protection.hidden).length && !rival) return null;
  // If a turned mesh bridges two people, a strip of hair can pass
  // through both the far eye and mouth while the estimated nose lies
  // beyond it. Keep the near side of that boundary, including its lip.
  const far=detail && points[detail.far], lip=points.mouth;
  const side=p=>((p.x-far.x)*(lip.y-far.y)-(p.y-far.y)*(lip.x-far.x))*
    (detail.far==='leftEye'?-1:1);
  const split=detail?.split && protection?.hairMask &&
    support(ids,far,.17*unit)[hair]>.35 && support(ids,lip,.17*unit)[hair]>.30 &&
    side(points.nose)>.12*unit*unit;
  if(split) protection.hidden.nose=true;
  const gap=detail?.atEdge && protection?.handMask && support(ids,points.nose,.17*unit)[body]>.75;
  if(gap && support(ids,points.mouth,.17*unit)[body]>.55) protection.hidden.mouth=true;
  if(!protection && !rival) return null;
  const {hairMask,handMask,contour,hidden={}}=protection||{};
  // A lock obscuring both lower landmarks may be bordered by a hood
  // or clothing. Confine the extra mask to those obstructed landmarks.
  const coveredLowerFace=hairMask && hidden.nose && hidden.mouth;
  const pixels=ctx.createImageData(size,size);
  for(let i=0;i<ids.length;i++) {
    const label=ids[i];
    const x=i%size,y=Math.floor(i/size);
    if(split) {
      if(side({x,y})>=0 || label===hair && (x-far.x)**2+(y-far.y)**2<(.4*unit)**2)
        pixels.data[4*i+3]=255;
      continue;
    }
    if(label===skin) continue;
    // Limit silhouette corrections to the nose. Other features can be
    // intentionally outside the face-skin class, especially around glasses.
    const rim=contour && label!==hair && label!==5 &&
      (i%size-points.nose.x)**2+(Math.floor(i/size)-points.nose.y)**2<(.39*unit)**2;
    const lower=coveredLowerFace && (label===4 || label===5) &&
      Math.min((x-points.nose.x)**2+(y-points.nose.y)**2,(x-lip.x)**2+(y-lip.y)**2)<(.58*unit)**2;
    if(rim || lower || gap && label===0 || hairMask && label===hair || handMask && label===body)
      pixels.data[4*i+3]=255;
  }
  ctx.putImageData(pixels,0,0);
  // Neighboring skin can have the same semantic label. Check the other
  // person's measured oval before letting the back profile cross it.
  let overlap=!!(gap || split);
  if(rival) {
    const path=new Path2D();
    for(const index of outline) {
      const p=project(rival.mesh[index]);
      path.lineTo(p.x,p.y);
    }
    path.closePath();
    // A fitted oval runs inside the foreground cheek. Account for its
    // outer margin in the foreground wearer's scale.
    const a=rival.anchors;
    const rivalUnit=scale*Math.hypot(a.leftEye.x-a.rightEye.x,a.leftEye.y-a.rightEye.y);
    ctx.lineWidth=Math.min(.5*unit,.27*rivalUnit);
    ctx.lineJoin='round';
    const covered=k=>ctx.isPointInPath(path,points[k].x,points[k].y) ||
      ctx.isPointInStroke(path,points[k].x,points[k].y);
    const near=face.leftEyeOpacity?'leftEye':'rightEye';
    if(face.profile && !covered(near) && (covered('nose') || covered('mouth'))) {
      ctx.fill(path);
      ctx.stroke(path);
      overlap=true;
    }
  }
  if(!protection && !overlap) return null;
  const info={hidden,hair:!!hairMask,hand:!!handMask,contour:!!contour,overlap};
  Object.defineProperty(info,'erase',{value:erase(mask,box,hidden,span)});
  return info;
}
