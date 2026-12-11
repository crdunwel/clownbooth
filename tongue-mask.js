(() => {
  'use strict';

  const columns = 48;
  const rows = 52;
  const neighbors = [[-1,0],[1,0],[0,-1],[0,1]];

  function median(values) {
    values.sort((a, b) => a-b);
    return values[values.length >> 1];
  }

  function mouthGrid(toImage, fromMouth, top, bottom, readPixel) {
    const start = toImage(fromMouth(-.72,top));
    const right = toImage(fromMouth(.72,top));
    const end = toImage(fromMouth(-.72,bottom));
    // A small distant mouth doesn't have enough source pixels to distinguish
    // tongue texture from a shaded chin or a GIF palette artifact.
    if (Math.hypot(right.x-start.x,right.y-start.y)<1.44*32) return;
    const a=(right.x-start.x)/columns, b=(right.y-start.y)/columns;
    const c=(end.x-start.x)/rows, d=(end.y-start.y)/rows;
    const data=new Uint8Array(columns*rows*4);
    for (let y=0;y<rows;y++) for (let x=0;x<columns;x++) {
      const pixel=readPixel(start.x+a*(x+.5)+c*(y+.5),start.y+b*(x+.5)+d*(y+.5));
      if (!pixel) continue;
      const i=4*(y*columns+x);
      data[i]=pixel[0];
      data[i+1]=pixel[1];
      data[i+2]=pixel[2];
      data[i+3]=255;
    }
    return data;
  }

  function colorBands(data, rowPosition) {
    const warmth=[], brightness=[];
    function color(index) {
      const i=index*4, r=data[i], g=data[i+1], b=data[i+2];
      return {warm:g-b, red:r-g, light:.25*r+.55*g+.20*b, alpha:data[i+3]};
    }
    // Take a nearby skin reference beside the lips, above the bottom ribbon.
    // A relative color test tolerates filters and a range of skin colors.
    for (let y=0;y<rows;y++) for (let x=0;x<columns;x++) {
      const flank=Math.abs(1.44*(x+.5)/columns-.72);
      if (flank<.52 || flank>.69 || Math.abs(rowPosition(y))>.24) continue;
      const {warm,red,light,alpha}=color(y*columns+x);
      if (alpha>235 && red>5 && light>27) {
        warmth.push(warm);
        brightness.push(light);
      }
    }
    if (warmth.length<20) return;
    const skinWarm=median(warmth), skinLight=median(brightness);
    if (skinWarm<7) return;
    const active=new Uint8Array(rows*columns);
    for (let y=0;y<rows;y++) for (let x=3;x<columns-3;x++) {
      const {warm,red,light,alpha}=color(y*columns+x);
      if (alpha>235 && red>=9 && light>=Math.max(28,.28*skinLight) &&
          warm<=.48*skinWarm && warm<.46*red+4) active[y*columns+x]=1;
    }
    return active;
  }

  // Find a single connected tissue region that starts inside the mouth and
  // visibly continues below the modeled lower lip. A dark cavity or colored
  // lipstick confined to the modeled mouth does not meet both tests.
  function crossingBand(active, rowPosition, openingFloor, lowerLip) {
    let best;
    for (let y=0;y<rows && rowPosition(y)<openingFloor-.08;y++) {
      for (let x=columns/4;x<3*columns/4;x++) {
        const origin=y*columns+x;
        if (active[origin]!==1) continue;
        const queue=[origin], bands=[];
        active[origin]=0;
        for (let head=0;head<queue.length;head++) {
          const index=queue[head], col=index%columns, row=(index-col)/columns;
          const band=bands[row] ||= {min:col,max:col};
          band.min=Math.min(band.min,col);
          band.max=Math.max(band.max,col);
          for (const [dx,dy] of neighbors) {
            const j=index+dy*columns+dx;
            if (!active[j] || col+dx<0 || col+dx>=columns) continue;
            active[j]=0;
            queue.push(j);
          }
        }
        const plausible=(b,minWidth)=>b && b.max-b.min>=minWidth && b.max-b.min<=32 &&
          Math.abs((b.max+b.min)/2-columns/2)<=10;
        const inside=bands.filter((b,i)=>plausible(b,6) && rowPosition(i)<openingFloor-.08).length;
        const exposed=bands.filter((b,i)=>plausible(b,9) && rowPosition(i)>lowerLip+.07).length;
        if (inside>=2 && exposed>=3 && (!best || queue.length>best.size)) {
          best={bands,size:queue.length};
        }
      }
    }
    return best?.bands;
  }

  function detect(source, lip, toImage, readPixel, jawOpen) {
    if (!source || !lip || !readPixel) return;
    if (Number.isFinite(jawOpen) && jawOpen<.10) return;
    const [outerTop,outerBottom,innerTop,innerBottom]=lip;
    const left=outerTop[0], right=outerTop.at(-1);
    const width=Math.hypot(right.x-left.x,right.y-left.y);
    if (!(width>0)) return;
    const direction=right.x>=left.x ? 1 : -1;
    const dx=direction*(right.x-left.x), dy=direction*(right.y-left.y);
    const center={x:(left.x+right.x)/2,y:(left.y+right.y)/2};
    const vertical=p=>((p.y-center.y)*dx-(p.x-center.x)*dy)/(width*width);
    const middle=arc=>arc.slice(3,-3).map(vertical);
    const ceiling=median(middle(innerTop)), floor=median(middle(innerBottom));
    if (floor-ceiling<.29) return;
    const lowerLip=Math.max(...middle(outerBottom));
    const top=ceiling+.07, bottom=lowerLip+.30;
    const rowStep=(bottom-top)/rows;
    const rowPosition=y=>top+(y+.5)*rowStep;
    const fromMouth=(x,y)=>({x:center.x+x*dx-y*dy,y:center.y+x*dy+y*dx});
    const data=mouthGrid(toImage,fromMouth,top,bottom,readPixel);
    if (!data) return;
    const active=colorBands(data,rowPosition);
    if (!active) return;
    const bands=crossingBand(active,rowPosition,floor,lowerLip);
    if (!bands) return;
    const first=bands.findIndex(band=>band && band.min<=columns/2-2 && band.max>=columns/2+2);
    if (first<0) return;
    const xAt=x=>1.44*x/columns-.72;
    function smooth(i,key) {
      // Reject one-row chroma speckles, then soften the remaining boundary.
      const edge=offset=>bands[Math.max(first, i+offset)]?.[key] ?? bands[i][key];
      const center=median([edge(-1),edge(0),edge(1)]);
      return (edge(-2)+2*edge(-1)+4*center+2*edge(1)+edge(2))/10;
    }
    const leftEdge=[], rightEdge=[];
    bands.forEach((_,i)=>{
      if (i<first) return;
      const y=rowPosition(i);
      leftEdge.push(fromMouth(xAt(smooth(i,'min')-.5),y));
      rightEdge.push(fromMouth(xAt(smooth(i,'max')+1.5),y));
    });
    return leftEdge.concat(rightEdge.reverse());
  }

  window.ClownTongueMask={detect};
})();
