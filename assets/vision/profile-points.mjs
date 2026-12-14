// Right-facing, single-channel 48px model. The batch-normalization coefficients
// are folded into the convolution kernels by detector/train-profile-points.py.
// [input channels, output channels, kernel size, stride]. No kernel = dense.
const coarse = [[1,12,3,2],[12,20,3,2],[20,32,3,2],[32,48,3,2],[432,80],[80,16]];
const local = [[1,10,3,2],[10,12,3,1],[12,20,3,2],[20,28,3,1],[28,32,3,1],[32,20,3,1],[20,3,1,1]];
const prior = [[.58,.37],[.76,.55],[.63,.68],[.18,.39],[.59,.86]];
const sigmoid = x => 1/(1+Math.exp(-x));
const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);

export function decode(buffer,heatmap=false) {
  const weights=new Float32Array(buffer);
  let offset=0;
  const read=n=>weights.subarray(offset,offset+=n);
  const net=(heatmap ? local : coarse).map(([inputs,outputs,kernel,stride])=>({
    inputs,outputs,kernel,stride,weights:read(inputs*outputs*(kernel ? kernel*kernel : 1)),bias:read(outputs)
  }));
  if (offset!==weights.length || !weights.every(Number.isFinite)) throw Error('Invalid profile point weights');
  return net;
}

// Channels first, zero padding. Only the output layer is linear.
export function predict(net,input) {
  let size=48;
  for (const {inputs,outputs,kernel,stride,weights,bias} of net) {
    if (!kernel) {
      const result=new Float32Array(outputs);
      for (let i=0, k=0;i<outputs;i++) {
        let v=bias[i];
        for(let j=0;j<inputs;j++) v+=input[j]*weights[k++];
        result[i]=outputs===16 ? v : Math.max(v,0);
      }
      input=result;
      continue;
    }
    if (kernel===1) {
      const count=size*size, maps=new Float32Array(outputs*count);
      for (let i=0;i<outputs;i++) for(let p=0;p<count;p++) {
        let v=bias[i];
        for (let j=0;j<inputs;j++) v+=input[p+j*count]*weights[i*inputs+j];
        maps[p+i*count]=v;
      }
      return maps;
    }
    const result=new Float32Array(outputs*(size/stride)**2);
    let index=0;
    for(let i=0;i<outputs;i++) {
      for(let y=0;y<size;y+=stride) for(let x=0;x<size;x+=stride) {
        let v=bias[i];
        for(let c=0;c<inputs;c++) {
          const start=(c*size+y-1)*size+x-1, k=(i*inputs+c)*9;
          for(let row=y ? 0 : 1;row<(y===size-1?2:3);row++) {
            const p=start+row*size, q=k+row*3;
            if(x) v+=input[p]*weights[q];
            v+=input[p+1]*weights[q+1];
            if(x<size-1) v+=input[p+2]*weights[q+2];
          }
        }
        result[index++]=Math.max(v,0);
      }
    }
    input=result;
    size/=stride;
  }
  return input;
}

function sample(ctx,source,turn,cx,cy,side) {
  const scale=48/side;
  ctx.resetTransform();
  ctx.clearRect(0,0,48,48);
  ctx.setTransform(turn*scale,0,0,scale,24-cx*scale*turn,24-cy*scale);
  ctx.drawImage(source,0,0);
  const data=ctx.getImageData(0,0,48,48).data;
  const pixels=new Float32Array(48*48);
  let sum=0, sq=0;
  for(let j=0,i=0;j<pixels.length;j++,i+=4) {
    const g=(77*data[i]+150*data[i+1]+29*data[i+2])/256;
    pixels[j]=g;
    sum+=g;
    sq+=g*g;
  }
  const mean=sum/pixels.length;
  const std=Math.sqrt(Math.max(400,sq/pixels.length-mean*mean));
  for(let j=0;j<pixels.length;j++) pixels[j]=(pixels[j]-mean)/std;
  return pixels;
}

function observe(ctx,source,net,{box,turn},factor) {
  const cx=box.x+box.width/2, cy=box.y+box.height/2, side=box.height*factor;
  const values=predict(net,sample(ctx,source,turn,cx,cy,side));
  const points=prior.map(([x,y],i)=>({
    x:cx+turn*side*(x+values[6+2*i]*.16-.5),
    y:cy+side*(y+values[7+2*i]*.16-.5),
    support:sigmoid(values[1+i])
  }));
  return {score:sigmoid(values[0]),points};
}

const mix=(p,q,t)=>({x:p.x+t*(q.x-p.x),y:p.y+t*(q.y-p.y)});

// YuNet predicts both eye locations even when only one eye is visible.
// Require the independent profile fit to agree in original image pixels.
export function combine(source,{box,anchors,turn,confidence},views) {
  const s=box.height;
  const average=fn=>views.reduce((sum,v)=>sum+fn(v),0)/views.length;
  const score=average(v=>v.score);
  if (score<(confidence>=.85 ? .68 : .85) || views.filter(v=>v.score>=.7).length<2) return null;
  const inside=p=>p.x>=0 && p.x<source.width && p.y>=0 && p.y<source.height;
  const [lid,tip,lip,ear,chin]=prior.map((_,i)=>{
    const p={x:average(v=>v.points[i].x),y:average(v=>v.points[i].y)};
    const spread=Math.max(...views.map(v=>distance(v.points[i],p)))/s;
    return {...p,support:inside(p) && spread<.085 ? average(v=>v.points[i].support) : 0};
  });
  const near=turn>0 ? 'leftEye' : 'rightEye';
  const far=turn>0 ? 'rightEye' : 'leftEye';
  const eye=anchors[near];
  if (lid.support<.60 || !inside(eye) || distance(lid,eye)>.13*s ||
      (tip.x-lid.x)*turn<.055*s || tip.y<lid.y+.035*s || lip.y<tip.y+.055*s ||
      (ear.x-lid.x)*turn>-.15*s || chin.y<lip.y+.035*s) return null;
  const noseOK=tip.support>=.82 && distance(tip,anchors.nose)<.125*s && inside(anchors.nose);
  const mouthOK=lip.support>=.80 && distance(lip,anchors.mouth)<.105*s && inside(anchors.mouth);
  if (!noseOK && !mouthOK) return null;
  const visible=mix(eye,lid,.32);
  const nose=mix(anchors.nose,tip,.4);
  const mouth=mix(anchors.mouth,lip,.48);
  if (mouth.y<=nose.y+.04*s || nose.y<=visible.y+.02*s ||
      (nose.x-visible.x)*turn<.035*s || distance(visible,mouth)>.55*s) return null;
  // Inset the pigment from the silhouette. Project a short hidden eye axis
  // for the four-point editor, using the chin for roll when it was measured.
  nose.x-=turn*.023*s;
  mouth.x-=turn*.016*s;
  const span=.32*s;
  const roll=chin.support>.70 ? Math.atan2(visible.x-chin.x,chin.y-visible.y) : 0;
  const hidden={x:visible.x+turn*.45*span*Math.cos(roll),y:visible.y+turn*.45*span*Math.sin(roll)};
  return {anchors:{[near]:visible,[far]:hidden,nose,mouth},
    profile:true,profileSpan:span,fromProfilePoints:true,inferred:true,detected:true,
    [near+'Opacity']:1,[far+'Opacity']:0,noseOpacity:Number(noseOK),mouthOpacity:Number(mouthOK),
    featureConfidence:{[near]:lid.support,[far]:0,nose:noseOK?tip.support:0,mouth:mouthOK?lip.support:0}};
}

// Localize each mark with an independent 12×12 response map. The prior
// limits jumps to similar textures on an adjacent person or the background.
function localize(ctx,source,model,face,{turn,box},factor) {
  const a=face.anchors, eye=turn>0?a.leftEye:a.rightEye;
  const center=mix(eye,a.mouth,.4), side=box.height*factor;
  const maps=predict(model,sample(ctx,source,turn,center.x,center.y,side));
  return [eye,a.nose,a.mouth].map((p,i)=>{
    let weight=0,x=0,y=0,peak=0;
    for (let j=0;j<144;j++) {
      const px=center.x+turn*side*((4*(j%12)+.5)/48-.5);
      const py=center.y+side*((4*Math.floor(j/12)+.5)/48-.5);
      const prior=((px-p.x)**2+(py-p.y)**2)/(.17*box.height)**2;
      const v=sigmoid(maps[i*144+j])**2*Math.exp(-.5*prior);
      x+=px*v;
      y+=py*v;
      weight+=v;
      peak=Math.max(peak,v);
    }
    return {x:x/weight,y:y/weight,score:Math.sqrt(peak)};
  });
}

export function refine(face,{box,turn},views) {
  const near=turn>0?'leftEye':'rightEye',far=turn>0?'rightEye':'leftEye';
  const a=face.anchors, s=box.height;
  for (const [i,key] of [near,'nose','mouth'].entries()) {
    if (!face[key+'Opacity']) continue;
    const average=fn=>views.reduce((sum,v)=>sum+fn(v[i]),0)/views.length;
    const p={x:average(q=>q.x),y:average(q=>q.y)};
    const score=average(q=>q.score);
    const spread=Math.max(...views.map(v=>distance(v[i],p)));
    if (!(score>=[.42,.46,.44][i] && spread<.078*s && distance(p,a[key])<.13*s)) {
      if (key===near) return null;
      face[key+'Opacity']=face.featureConfidence[key]=0;
      continue;
    }
    face.featureConfidence[key]=Math.min(face.featureConfidence[key],score);
    // The heatmap targets the tip. Keep the nose dab inside the edge.
    if (key==='nose') p.x-=turn*.050*s;
    if (key==='mouth') p.x-=turn*.012*s;
    const adjusted=mix(a[key],p,.58);
    if (key===near) {
      adjusted.y+=s*.025;
      a[far].x+=adjusted.x-a[key].x;
      a[far].y+=adjusted.y-a[key].y;
    }
    a[key]=adjusted;
  }
  if (!face.noseOpacity && !face.mouthOpacity || a.nose.y<a[near].y+.028*s ||
      a.mouth.y<a.nose.y+.032*s || (a.nose.x-a[near].x)*turn<.03*s) return null;
  return face;
}

export async function recover(source,known,candidates,[net,model],signal,maxFaces) {
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=48;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  const additions=[];
  for(const hint of candidates.slice(0,8)) {
    await new Promise(resolve=>setTimeout(resolve,0));
    signal?.throwIfAborted();
    const all=known.concat(additions);
    if (!window.ClownGroupRecovery.separateWearer(hint,all)) continue;
    const views=[1.12,1.27,1.42].map(scale=>observe(ctx,source,net,hint,scale));
    const fit=combine(source,hint,views);
    if (!fit) continue;
    const crops=[.83,1.03,1.23].map(scale=>localize(ctx,source,model,fit,hint,scale));
    const face=refine(fit,hint,crops);
    if (!face || !window.ClownGroupRecovery.separateWearer(face,all)) continue;
    if (Object.entries(face.anchors).some(([key,p])=>face[key+'Opacity'] &&
        !(p.x>=0 && p.y>=0 && p.x<source.width && p.y<source.height))) continue;
    additions.push(face);
    if (all.length+1>=maxFaces) break;
  }
  return additions;
}
