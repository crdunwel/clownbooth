// OpenCV Zoo YuNet 2023mar, quantized weights and a fixed float32 CPU graph.
(() => {
  'use strict';
  const side = 640;
  let model, rgba, heads;

  async function initialize({code,packed}) {
    const {instance}=await WebAssembly.instantiate(code);
    model=instance.exports;
    const count=model.weightCount();
    const weights=new Float32Array(model.memory.buffer,model.weights(),count);
    const data=new DataView(packed);
    // Scales and biases use IEEE binary16. The graph runs in float32.
    const half=offset=>{
      const bits=data.getUint16(offset,true), exp=(bits>>>10)&31, fraction=bits&1023;
      const value=exp ? (1024+fraction)*2**(exp-25) : fraction*2**-24;
      return (bits&32768) ? -value : value;
    };
    let offset=0, dst=0;
    while (offset<packed.byteLength) {
      const rows=data.getUint16(offset,true), channels=data.getUint8(offset+2), bits=data.getUint8(offset+3);
      const calibration=offset+4, bias=calibration+channels*2, codes=bias+channels*2;
      const end=codes+rows*channels;
      if (!rows || !channels || bits!==8 || end>packed.byteLength || dst+(rows+1)*channels>count) {
        throw Error('Invalid YuNet weight layout');
      }
      const scales=new Float32Array(channels);
      for (let c=0;c<channels;c++) scales[c]=half(calibration+c*2);
      for (let r=0;r<rows;r++) {
        for (let c=0;c<channels;c++) {
          weights[dst++]=(data.getUint8(codes+r*channels+c)-127)*scales[c];
        }
      }
      for (let c=0;c<channels;c++) weights[dst++]=half(bias+c*2);
      offset=end;
    }
    if (dst!==count || offset!==packed.byteLength) throw Error('Incomplete YuNet weights');
    rgba=new Uint8Array(model.memory.buffer,model.input(),side*side*4);
    heads=[8,16,32].map(stride=>{
      const width=side/stride, pixels=width*width;
      const view=(name,channels)=>new Float32Array(model.memory.buffer,model[name+'_'+stride](),pixels*channels);
      return {stride,width,pixels,cls:view('cls',4),obj:view('obj',4),boxes:view('bbox',4),points:view('kps',12)};
    });
  }

  function overlaps(a,b) {
    const width=Math.max(0,Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x));
    const height=Math.max(0,Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y));
    const intersection=width*height;
    return intersection>0.30*(a.width*a.height+b.width*b.height-intersection);
  }

  function detect(pixels,scale,groupTile,profileHints) {
    // The lowest tier only proposes regions to a separate profile model.
    const threshold=profileHints ? .70 : groupTile ? .81 : .90;
    rgba.set(pixels);
    model.run();
    const hits=[];
    for (const {stride,width,pixels:count,cls,obj,boxes,points} of heads) {
      const unit=stride/scale;
      for (let p=0;p<count;p++) {
        // Both sigmoid outputs must individually exceed threshold squared.
        const ci=p*4, floor=profileHints ? -.05 : 0;
        if (cls[ci]<=floor || obj[ci]<=floor) continue;
        const confidence=1/Math.sqrt((1+Math.exp(-cls[ci]))*(1+Math.exp(-obj[ci])));
        if (confidence<threshold) continue;
        const gx=p%width, gy=Math.floor(p/width);
        const w=Math.exp(boxes[ci+2])*unit, h=Math.exp(boxes[ci+3])*unit;
        const box={x:(gx+boxes[ci])*unit-w/2,y:(gy+boxes[ci+1])*unit-h/2,width:w,height:h};
        const pt=i=>({x:(gx+points[p*12+i*2])*unit,y:(gy+points[p*12+i*2+1])*unit});
        hits.push({confidence,box,eyes:[pt(0),pt(1)],nose:pt(2),mouthCorners:[pt(3),pt(4)]});
      }
    }
    const kept=[];
    for (const hit of hits.sort((a,b)=>b.confidence-a.confidence)) {
      if (!kept.some(other=>overlaps(hit.box,other.box))) kept.push(hit);
    }
    return kept;
  }

  self.onmessage=async ({data})=>{
    try {
      if (data.code) { await initialize(data); self.postMessage({ready:true}); }
      else self.postMessage({faces:detect(data.pixels,data.scale,data.groupTile,data.profileHints)});
    } catch (error) { self.postMessage({error:error.message || 'YuNet inference failed'}); }
  };
})();
