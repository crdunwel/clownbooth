(() => {
  'use strict';

  const features = ['leftEye', 'rightEye', 'nose', 'mouth'];
  const trackingCache = new WeakMap();
  const span = ({leftEye, rightEye}) => Math.hypot(rightEye.x - leftEye.x, rightEye.y - leftEye.y);

  function surface(width, height, read = false) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas.getContext('2d', {willReadFrequently:read});
  }

  // Carry each manual correction along the moving eye line, then apply the
  // editor's additional rotation about the tracked nose.
  function fitPoints(original, edited, tracked, rotation) {
    const x = original.rightEye.x - original.leftEye.x, y = original.rightEye.y - original.leftEye.y;
    const u = tracked.rightEye.x - tracked.leftEye.x, v = tracked.rightEye.y - tracked.leftEye.y;
    const denominator = Math.max(0.000001, x*x + y*y);
    const a = (u*x + v*y) / denominator, b = (v*x - u*y) / denominator;
    const points = {};
    for (const name of features) {
      const dx = edited[name].x - original[name].x, dy = edited[name].y - original[name].y;
      points[name] = {x:tracked[name].x + a*dx - b*dy, y:tracked[name].y + b*dx + a*dy};
    }
    if (rotation) {
      const angle = rotation * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
      for (const name of features) {
        const dx = points[name].x - points.nose.x, dy = points[name].y - points.nose.y;
        points[name] = {x:points.nose.x + dx*cos - dy*sin, y:points.nose.y + dx*sin + dy*cos};
      }
    }
    return points;
  }

  // Compare four small patches on consecutive composited frames. This also
  // follows a hand-placed face on drawings that the landmark model can't see.
  function patchMotion(before, after, width, height, point, distance) {
    const x = Math.round(point.x), y = Math.round(point.y), edge = 4;
    if (x < edge || y < edge || x >= width-edge || y >= height-edge) return null;
    const offsets = [];
    let lo = 255, hi = 0;
    for (let j=-edge; j<=edge; j+=2) for (let i=-edge; i<=edge; i+=2) {
      const k = (y+j)*width + x+i;
      offsets.push(k);
      lo = Math.min(lo, before[k]);
      hi = Math.max(hi, before[k]);
    }
    if (hi-lo < 16) return null;
    let best = Infinity, mx = 0, my = 0;
    function consider(dx, dy) {
      if (x+dx < edge || x+dx >= width-edge || y+dy < edge || y+dy >= height-edge) return;
      const shift = dy*width + dx;
      let sum = 0;
      for (const k of offsets) {
        sum += Math.abs(before[k] - after[k+shift]);
        if (sum >= best*offsets.length) return;
      }
      const score = sum/offsets.length + (dx*dx + dy*dy)*0.012;
      if (score < best) { best=score; mx=dx; my=dy; }
    }
    consider(0,0);
    if (best > 0) {
      for (let dy=-distance; dy<=distance; dy++) for (let dx=-distance; dx<=distance; dx++) consider(dx,dy);
    }
    if (best > 24) return null;
    const shift = my*width + mx;
    let min = 255, max = 0;
    for (const k of offsets) {
      min = Math.min(min, after[k+shift]);
      max = Math.max(max, after[k+shift]);
    }
    return max-min >= (hi-lo)*.4 ? {x:mx,y:my} : null;
  }

  function predict(anchors, before, after, width, height, sx, sy) {
    const radius = Math.min(18, Math.max(6, Math.round(span(anchors)*sx*.6)));
    const offsets = features.map(k => patchMotion(before, after, width, height,
      {x:anchors[k].x*sx, y:anchors[k].y*sy}, radius)).filter(Boolean);
    if (offsets.length < 2) return {anchors, matched:false};
    // Two independently matched regions must agree before moving the paint.
    const neighbors = offsets.map(a => offsets.filter(b => Math.hypot(a.x-b.x, a.y-b.y) <= 3));
    const group = neighbors.sort((a,b) => b.length-a.length)[0];
    if (group.length < 2) return {anchors, matched:false};
    const dx=group.reduce((sum,d) => sum+d.x,0)/group.length/sx;
    const dy=group.reduce((sum,d) => sum+d.y,0)/group.length/sy;
    return {anchors:Object.fromEntries(features.map(k => [k,{x:anchors[k].x+dx,y:anchors[k].y+dy}])), matched:true};
  }

  function packMesh(face) {
    const data = new Float32Array(face.mesh.length*3);
    face.mesh.forEach((p,i) => { data[3*i]=p.x; data[3*i+1]=p.y; data[3*i+2]=p.z; });
    return {anchors:face.anchors, swapped:face.swapped, data};
  }

  function unpackMesh(track, fallback) {
    if (!track.data) return fallback;
    const mesh = Array.from({length:track.data.length/3}, (_,i) =>
      ({x:track.data[3*i], y:track.data[3*i+1], z:track.data[3*i+2]}));
    return {anchors:track.anchors, swapped:track.swapped, mesh};
  }

  function tracker(source, faces) {
    // A hand-placed fit tracks its own features when the original guess was
    // approximate or the user explicitly selected a different subject.
    const meshFaces = faces.map(face => face.geometry?.mesh && !face.geometry.inferred &&
      Math.hypot(face.anchors.nose.x-face.guideAnchors.nose.x, face.anchors.nose.y-face.guideAnchors.nose.y)
      < Math.max(8, span(face.guideAnchors)*1.4));
    const bases = faces.map((face,i) => meshFaces[i] ? face.guideAnchors : face.anchors);
    const referenceIndex = source.fitFrameIndex ?? 0;
    // If the sparse fitting pass missed a brief appearance, keep looking as
    // the video renders. A user who marked a face explicitly can track it by hand.
    const searchForFace = source.kind === 'video' && source.fitDetected === false &&
      faces.length === 1 && !faces[0].manuallyPlaced;
    const signature = JSON.stringify([bases, referenceIndex, searchForFace, meshFaces]);
    let cache = trackingCache.get(source);
    if (!cache || cache.signature !== signature) {
      cache = {signature, frames:[]};
      trackingCache.set(source,cache);
    }
    let useModel = searchForFace || meshFaces.some(Boolean);
    let last = bases;
    let visible = faces.map(() => false);
    let prevGray;
    const ratio = Math.min(1, 224/Math.max(source.width,source.height));
    const w = Math.max(1, Math.round(source.width*ratio)), h = Math.max(1, Math.round(source.height*ratio));
    const small = surface(w,h,true);
    small.globalCompositeOperation = 'copy';
    const allCached = cache.frames.length === source.frameCount;

    async function follow(canvas,index,signal) {
      if (allCached) return cache.frames[index];
      small.drawImage(canvas,0,0,w,h);
      const rgba = small.getImageData(0,0,w,h).data;
      const gray = new Uint8Array(w*h);
      for (let i=0; i<gray.length; i++) {
        const p=i*4;
        gray[i] = (rgba[p]*.299 + rgba[p+1]*.587 + rgba[p+2]*.114)*rgba[p+3]/255;
      }
      let tracks = cache.frames[index];
      if (!tracks && index === referenceIndex && !searchForFace) {
        tracks = bases.map(anchors => ({anchors, visible:true}));
      }
      if (!tracks) {
        const predictions = last.map((anchors,i) => visible[i]
          ? predict(anchors, prevGray, gray, w, h, w/source.width, h/source.height)
          : {anchors, matched:false});
        let candidates = [];
        if (useModel) {
          try { candidates = await window.ClownMesh.detect(canvas,'FRAME'); }
          catch { useModel = false; }
          signal.throwIfAborted();
        }
        const pairs = [];
        predictions.forEach(({anchors},i) => {
          if (!meshFaces[i] && !searchForFace) return;
          candidates.forEach((candidate,j) => {
            const scale = span(candidate.anchors)/Math.max(1,span(anchors));
            const distance = Math.hypot(candidate.anchors.nose.x-anchors.nose.x, candidate.anchors.nose.y-anchors.nose.y);
            const cost = distance/Math.max(8,span(anchors)) + Math.abs(Math.log(scale));
            // A solo portrait can cut straight to a different framing. With
            // several faces, require proximity to retain their assigned styles.
            if (cost < 1.95 || (faces.length === 1 && candidates.length === 1)) pairs.push({i,j,cost});
          });
        });
        const matches = new Map(), used = new Set();
        for (const {i,j} of pairs.sort((a,b) => a.cost-b.cost)) {
          if (!matches.has(i) && !used.has(j)) { matches.set(i,candidates[j]); used.add(j); }
        }
        tracks = predictions.map(({anchors,matched},i) => {
          if (matches.has(i)) return {...packMesh(matches.get(i)), visible:true};
          const holdManual = !searchForFace && index >= referenceIndex && (!useModel || !meshFaces[i]);
          return {anchors, visible:matched || holdManual};
        });
      }
      cache.frames[index] = tracks;
      last = tracks.map(t => t.anchors);
      visible = tracks.map(t => t.visible);
      prevGray = gray;
      return tracks;
    }
    return {bases, follow};
  }

  async function encode(source, {frame, photoRect, faces, signal, onFrame}) {
    signal.throwIfAborted();
    // Cap aggregate work as well as single-frame size. Keep every source frame.
    const scale = Math.min(1, 640/Math.max(frame.width,frame.height),
      Math.sqrt(32_000_000/(frame.width*frame.height*source.frameCount)));
    const output = surface(Math.max(1,Math.round(frame.width*scale)), Math.max(1,Math.round(frame.height*scale)),true);
    const sx = output.canvas.width/frame.width, sy = output.canvas.height/frame.height;
    const x = Math.round(photoRect.x*sx), y = Math.round(photoRect.y*sy);
    const w = Math.max(1,Math.round((photoRect.x+photoRect.width)*sx)-x);
    const h = Math.max(1,Math.round((photoRect.y+photoRect.height)*sy)-y);
    output.drawImage(frame,0,0,output.canvas.width,output.canvas.height);
    // Erase the poster underneath transparent regions and fractional crop edges.
    output.fillStyle = '#fff9e9';
    output.fillRect(Math.floor(photoRect.x*sx), Math.floor(photoRect.y*sy),
      Math.ceil((photoRect.x+photoRect.width)*sx)-Math.floor(photoRect.x*sx),
      Math.ceil((photoRect.y+photoRect.height)*sy)-Math.floor(photoRect.y*sy));
    const paint = surface(w,h,true);
    const styles = faces.map(face => {
      const sizes = {};
      for (const name of [...features,'cheeks']) {
        sizes[name]=(face.baseSizes[name]??1)*(face.adjustments[name]??1)*(face.adjustments.all??1);
      }
      return {...face,sizes};
    });
    const motion = styles.length ? tracker(source,styles) : null;
    const iterator = source.frames(signal)[Symbol.asyncIterator]();

    async function next(index) {
      signal.throwIfAborted();
      const {value,done} = await iterator.next();
      signal.throwIfAborted();
      if (done || value.index !== index) throw Error('The GIF ended before the expected frame.');
      const {canvas,delay} = value;
      paint.resetTransform();
      paint.clearRect(0,0,w,h);
      paint.scale(w/source.width,h/source.height);
      paint.drawImage(canvas,0,0);
      if (motion) {
        const tracks = await motion.follow(canvas,index,signal);
        signal.throwIfAborted();
        for (let i=styles.length-1; i>=0; i--) {
          const face = styles[i], track = tracks[i];
          if (!track.visible || face.intensity <= 0) continue;
          const anchors = fitPoints(motion.bases[i],face.anchors,track.anchors,face.rotation);
          window.ClownPaint.draw(paint,anchors,face.look,face.intensity/100,face.sizes,
            unpackMesh(track,face.geometry),canvas);
        }
      }
      output.fillRect(x,y,w,h);
      output.drawImage(paint.canvas,x,y,w,h);
      return {canvas:output.canvas,delay};
    }
    try {
      return await window.ClownPrintEffects.encodeFrames({frameCount:source.frameCount, repeat:source.repeat,
        localPalette:true, signal, onFrame, next});
    } finally {
      await iterator.return?.();
    }
  }

  window.ClownGifRender = {encode};
})();
