(() => {
  'use strict';

  // Trace a broad dark brim against the lit forehead in eye-line coordinates.
  // Keep the search above the eyelids and require a deep dark band so brows
  // and glasses frames cannot supply the edge on their own.
  const step = .02;
  const start = -1.14;
  const columns = 61;
  const spacing = .045;
  const columnX = i => (i - (columns-1)/2)*spacing;

  function luminance(color) {
    return color ? .21*color[0]+.72*color[1]+.07*color[2] : NaN;
  }

  function findEdge(sample, x) {
    const light = Array.from({length:58}, (_, i) => luminance(sample(x,start+i*step)));
    let strongest = null;
    for (let i=15; i<light.length-6; i++) {
      const y = start+i*step;
      if (y>-.12) break;
      const above = (light[i-3]+light[i-2]+light[i-1])/3;
      const below = (light[i+1]+light[i+2]+light[i+3])/3;
      const contrast = below-above;
      if (!(contrast>=24 && above<.69*below)) continue;
      const threshold = above+.25*contrast;
      const dark = light.slice(i-13,i-3).filter(value=>value<=threshold).length;
      if (dark<8 || !(light[i+4]>=above+.65*contrast)) continue;
      if (!strongest || contrast>strongest.contrast) strongest = {y,contrast};
    }
    return strongest?.y;
  }

  function followEdge(edges, sample, origin, direction) {
    const points = [];
    let previous = origin;
    for (let i=origin.i+direction; i>=0 && i<edges.length; i+=direction) {
      const gap = Math.abs(i-previous.i), y = edges[i];
      if (gap>10) break;
      if (y===undefined || Math.abs(y-previous.y)>Math.min(.18,.04*gap+.035)) continue;
      if (gap>3) {
        // A brow or a deep shadow can hide the lower edge. Bridge the gap
        // only where the predicted brim still has dark pixels above it.
        const near = luminance(sample(columnX(previous.i),previous.y+.065));
        const far = luminance(sample(columnX(i),y+.065));
        const midpoint = luminance(sample(columnX((i+previous.i)/2),(y+previous.y)/2-.065));
        if (!(midpoint < .72*(near+far)/2)) continue;
      }
      previous = {i,y};
      points.push(previous);
    }
    return points;
  }

  function detect(anchors, readPixel) {
    const {leftEye,rightEye} = anchors;
    const dx = rightEye.x-leftEye.x, dy = rightEye.y-leftEye.y;
    if (Math.hypot(dx,dy)<48) return null;
    const centerX = (leftEye.x+rightEye.x)/2, centerY = (leftEye.y+rightEye.y)/2;
    const point = (x,y) => ({x:centerX+dx*x-dy*y,y:centerY+dy*x+dx*y});
    const sample = (x,y) => {
      const p = point(x,y);
      return readPixel(p.x,p.y);
    };

    // A brim crosses the bridge. Most portraits fail this small probe, so
    // ordinary frames avoid a full scan.
    const bridge = [-.16,0,.16].map(x=>findEdge(sample,x));
    if (bridge.filter(y=>y>=-.64).length<2) return null;

    const edges = Array.from({length:columns}, (_, i)=>findEdge(sample,columnX(i)));
    const middle = (columns-1)/2;
    const seed = [middle,middle-3,middle+3].find(i=>edges[i]>=-.64);
    if (seed===undefined) return null;
    const origin = {i:seed,y:edges[seed]};
    const brim = followEdge(edges,sample,origin,-1).reverse().concat(origin,followEdge(edges,sample,origin,1));
    if (columnX(brim[0].i)>-.58 || columnX(brim.at(-1).i)<.58 || brim.length<24) return null;

    const border = brim.map(({i,y},j) => {
      const before = brim[j-1]?.y ?? y, after = brim[j+1]?.y ?? y;
      return point(columnX(i),(before+2*y+after)/4+.015);
    });
    return [point(columnX(brim[0].i),-8), ...border, point(columnX(brim.at(-1).i),-8)];
  }

  window.ClownForeheadMask = { detect };
})();
