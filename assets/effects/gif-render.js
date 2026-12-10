(() => {
  'use strict';

  const features = ['leftEye', 'rightEye', 'nose', 'mouth'];
  const trackingCache = new WeakMap();
  const poseCache = new WeakMap();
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
  function patchMotion(before, after, width, height, point, distance, expected = point) {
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
    const ox = Math.round(expected.x)-x, oy = Math.round(expected.y)-y;
    let best = Infinity, mx = 0, my = 0;
    function consider(dx, dy) {
      if (x+dx < edge || x+dx >= width-edge || y+dy < edge || y+dy >= height-edge) return;
      const shift = dy*width + dx;
      let sum = 0;
      for (const k of offsets) {
        sum += Math.abs(before[k] - after[k+shift]);
        if (sum >= best*offsets.length) return;
      }
      const score = sum/offsets.length + ((dx-ox)**2 + (dy-oy)**2)*0.012;
      if (score < best) { best=score; mx=dx; my=dy; }
    }
    consider(ox,oy);
    if (best > 0) {
      for (let dy=-distance; dy<=distance; dy++) for (let dx=-distance; dx<=distance; dx++) consider(ox+dx,oy+dy);
    }
    if (best > 24) return null;
    const shift = my*width + mx;
    let min = 255, max = 0;
    for (const k of offsets) {
      min = Math.min(min, after[k+shift]);
      max = Math.max(max, after[k+shift]);
    }
    return max-min >= (hi-lo)*.4 ? {x:mx,y:my,error:best,contrast:hi-lo} : null;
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
    return {anchors:Object.fromEntries(features.map(k => [k,{x:anchors[k].x+dx,y:anchors[k].y+dy}])), matched:true, support:group.length};
  }

  function nearEdge(anchors, width, height) {
    const margin = span(anchors) * 0.75;
    return features.some(name => {
      const p = anchors[name];
      return Math.min(p.x, p.y, width-p.x, height-p.y) < margin;
    });
  }

  // Match eye corners, brow, and upper cheek against a previously established
  // face. The current frame must still contain several pieces of the same eye
  // region. Successive guesses never become the appearance template.
  function followPartial(reference, last, gray, w, h, sx, sy) {
    const dx = reference.anchors.rightEye.x-reference.anchors.leftEye.x;
    const dy = reference.anchors.rightEye.y-reference.anchors.leftEye.y;
    const nose = reference.anchors.nose, left = reference.anchors.leftEye;
    const down = Math.sign(dx*(nose.y-left.y)-dy*(nose.x-left.x)) || 1;
    const radius = Math.min(18, Math.max(5, Math.round(span(last)*sx*.55)));
    let best = null;
    for (const [eye, side] of [['leftEye',-1],['rightEye',1]]) {
      const origin = reference.anchors[eye], predicted = last[eye];
      const ex = predicted.x*sx, ey = predicted.y*sy;
      if (ex < -radius || ex > w+radius || ey < -radius || ey > h+radius) continue;
      const matches = [];
      for (const [along, below] of [[0,0],[-.23,0],[.25,0],[0,-.32],[-.23,-.45],
        [.32,-.42],[.48,-.12],[-.25,.27],[.23,.32],[0,.48]]) {
        const rx = (along*side*dx-below*down*dy)*sx, ry = (along*side*dy+below*down*dx)*sy;
        const start = {x:origin.x*sx+rx, y:origin.y*sy+ry};
        // Overlapping samples on very small faces are not independent evidence.
        if (matches.some(m => Math.hypot(start.x-m.start.x, start.y-m.start.y) < 3.5)) continue;
        const end = {x:ex+rx, y:ey+ry};
        const patch = patchMotion(reference.gray, gray, w, h, start, radius, end);
        if (!patch || patch.error > Math.min(17, 4+patch.contrast*.17)) continue;
        matches.push({x:patch.x-(predicted.x-origin.x)*sx,
          y:patch.y-(predicted.y-origin.y)*sy, start, inner:Math.hypot(along,below)<.35});
      }
      for (const pivot of matches) {
        const group = matches.filter(m => Math.hypot(m.x-pivot.x,m.y-pivot.y) <= 2.5);
        if (group.length < 3 || !group.some(m => m.inner) || (best && group.length <= best.count)) continue;
        const x = group.reduce((n,m) => n+m.x,0)/group.length, y = group.reduce((n,m) => n+m.y,0)/group.length;
        if (ex+x < 0 || ex+x >= w || ey+y < 0 || ey+y >= h) continue;
        best = {x,y,count:group.length};
      }
    }
    if (!best) return null;
    return Object.fromEntries(features.map(k => [k,{x:last[k].x+best.x/sx, y:last[k].y+best.y/sy}]));
  }

  // Eye matches can carry the head past the edge, but cannot establish that
  // the lips are still exposed. Check separate patches along the last measured
  // mouth against the current pixels before painting its extrapolated shape.
  function mouthSupport(reference, anchors, gray, w, h, sx, sy) {
    const start = reference.anchors.mouth, end = anchors.mouth;
    const x = end.x*sx, y = end.y*sy;
    const margin = Math.min(x, y, w-1-x, h-1-y);
    if (margin <= 0) return 0;
    const eyes = reference.anchors;
    const dx = (eyes.rightEye.x-eyes.leftEye.x)*sx, dy = (eyes.rightEye.y-eyes.leftEye.y)*sy;
    const d = Math.hypot(dx, dy);
    const radius = Math.max(1, Math.min(4, Math.round(d*0.075)));
    const positions = [];
    for (const along of [0, -0.32, 0.32, -0.17, 0.17]) {
      if (positions.some(m => Math.abs(m.along-along)*d < 3)) continue;
      const offset = {x:along*dx, y:along*dy};
      const from = {x:start.x*sx+offset.x, y:start.y*sy+offset.y};
      const to = {x:x+offset.x, y:y+offset.y};
      const patch = patchMotion(reference.gray, gray, w, h, from, radius, to);
      if (!patch || patch.error > Math.min(15, 3+patch.contrast*0.13)) continue;
      positions.push({along, x:patch.x-(Math.round(to.x)-Math.round(from.x)),
        y:patch.y-(Math.round(to.y)-Math.round(from.y))});
    }
    // Require two independent regions to agree, including one on the lips
    // themselves. A shirt collar or a visible cheek alone is insufficient.
    for (const m of positions) {
      if (Math.abs(m.along) > 0.2) continue;
      if (positions.some(n => n !== m && Math.hypot(n.x-m.x,n.y-m.y) <= 1.6)) {
        const coverage = Math.min(1, margin / Math.max(4, d*0.20));
        return coverage*coverage*(3-2*coverage);
      }
    }
    return 0;
  }

  function grayscale(canvas, small) {
    const {width, height} = small.canvas;
    small.drawImage(canvas, 0, 0, width, height);
    const rgba = small.getImageData(0, 0, width, height).data;
    const gray = new Uint8Array(width * height);
    for (let i = 0; i < gray.length; i++) {
      const p = i * 4;
      gray[i] = (rgba[p]*0.299 + rgba[p+1]*0.587 + rgba[p+2]*0.114) * rgba[p+3]/255;
    }
    return gray;
  }

  function bodyTracker(source, body) {
    // A strong fit on a later video frame can also seed earlier frames. Only
    // transfer it when multiple parts of the torso agree on their movement.
    const ratio = Math.min(1, 224 / Math.max(source.width, source.height));
    const w = Math.max(1, Math.round(source.width * ratio)), h = Math.max(1, Math.round(source.height * ratio));
    const sx = w / source.width, sy = h / source.height;
    const small = surface(w, h, true);
    small.globalCompositeOperation = 'copy';
    const referenceIndex = body.frameIndex ?? source.fitFrameIndex ?? 0;
    let cache = poseCache.get(source);
    if (!cache || cache.pose !== body.pose || cache.referenceIndex !== referenceIndex) {
      cache = {pose:body.pose, referenceIndex, frames:new Map()};
      poseCache.set(source, cache);
    }
    const complete = cache.frames.size === source.frameCount;

    function bodyPixels(canvas) {
      // Video decoders sample fractional-pixel translations differently. Filter
      // high-frequency edges before checking independent body regions.
      const pixels = grayscale(canvas, small);
      const filtered = pixels.slice();
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        const i = y*w+x;
        filtered[i] = (4*pixels[i] + 2*(pixels[i-1] + pixels[i+1] + pixels[i-w] + pixels[i+w]) +
          pixels[i-w-1] + pixels[i-w+1] + pixels[i+w-1] + pixels[i+w+1])/16;
      }
      return filtered;
    }

    // Reject a coincidental match against a new scene or newly visible head.
    // Compare a wider area than the small, high-contrast motion patches.
    function similar(before, after, x, y, shift, radius) {
      let n = 0, error = 0;
      for (let j = -radius; j <= radius; j += 2) for (let i = -radius; i <= radius; i += 2) {
        const px = Math.round(x) + i, py = Math.round(y) + j;
        const qx = px + shift.x, qy = py + shift.y;
        if (Math.min(px, py, qx, qy) < 0 || Math.max(px,qx) >= w || Math.max(py,qy) >= h) continue;
        error += Math.abs(before[py*w+px] - after[qy*w+qx]);
        n++;
      }
      return n >= 9 && error/n <= 13;
    }
    function translated(template, next) {
      const {pose, pixels} = template;
      const dx = pose.hip.x - pose.shoulder.x, dy = pose.hip.y - pose.shoulder.y;
      const length = Math.hypot(dx, dy);
      const samples = [];
      for (const along of [0.04, 0.35, 0.68, 0.94]) for (const side of [-0.33, 0, 0.33]) {
        samples.push({x:(pose.shoulder.x + along*dx + side*pose.span*dy/length)*sx,
          y:(pose.shoulder.y + along*dy - side*pose.span*dx/length)*sy});
      }
      const radius = Math.min(20, Math.max(7, Math.round(pose.span*sx*0.55)));
      const offsets = samples.map(p => patchMotion(pixels, next, w, h, p, radius)).filter(Boolean);
      const matches = offsets.map(a => offsets.filter(b => Math.hypot(a.x-b.x, a.y-b.y) <= 2))
        .sort((a,b) => b.length-a.length)[0];
      if (!matches || matches.length < Math.max(4, offsets.length*0.6)) return null;
      const shift = {x:Math.round(matches.reduce((n,d) => n+d.x, 0)/matches.length),
        y:Math.round(matches.reduce((n,d) => n+d.y, 0)/matches.length)};
      if (samples.filter(p => similar(pixels, next, p.x, p.y, shift, 6)).length < 10) return null;
      const move = p => p && ({x:p.x + shift.x/sx, y:p.y + shift.y/sy});
      const facePoints = pose.facePoints.map(move);
      if (pose.head) {
        if (!similar(pixels, next, pose.head.x*sx, pose.head.y*sy, shift,
            Math.max(5, Math.min(28, Math.round(pose.span*sx*0.35))))) return null;
      } else if (!(['x','y'].some(axis => facePoints.every(p => p[axis] < 0) ||
          facePoints.every(p => p[axis] > (axis === 'x' ? source.width : source.height))))) return null;
      const arms = pose.arms.map(arm => arm.map(p => p && similar(pixels, next, p.x*sx, p.y*sy, shift, 5) ? move(p) : null));
      return {...pose, facePoints, head:move(pose.head), shoulder:move(pose.shoulder), hip:move(pose.hip),
        arms:arms.map(arm => arm[0] ? arm : [null, null, null])};
    }

    const reference = complete ? null : {pose:body.pose, pixels:bodyPixels(body.reference || source.poster)};
    let last;
    return async (canvas, index, signal, faceTrack) => {
      if (complete) return cache.frames.get(index);
      const pixels = bodyPixels(canvas);
      let pose = cache.frames.get(index);
      if (!cache.frames.has(index)) {
        let detectorFailed = false;
        if (index === referenceIndex) pose = body.pose;
        else {
          pose = null;
          try {
            // A torso fitted to a visible face stays associated with that
            // person, including when the user turns their face paint off.
            const anchors = faceTrack?.visible ? faceTrack.anchors : null;
            const detectPose = () => body.subject
              ? anchors && window.ClownBodyArt.detect(canvas, {faces:[anchors]})
              : window.ClownBodyArt.detect(canvas);
            if (body.subject || !(await window.ClownMesh.detect(canvas, 'FRAME')).length) {
              signal.throwIfAborted();
              // Occasionally measure arm and torso angles again. Between
              // measurements, matching image patches keep the paint steady.
              const refresh = body.subject && anchors && index % 4 === 0;
              if (refresh) pose = await detectPose();
              if (!pose) {
                pose = (last && index % 12 !== 0 && translated(last, pixels)) || translated(reference, pixels);
                if (pose && body.subject && anchors &&
                    Math.hypot(anchors.nose.x-pose.head.x, anchors.nose.y-pose.head.y) > pose.span*0.4) pose = null;
                if (!pose && !refresh) pose = await detectPose();
              }
            }
          } catch {
            detectorFailed = true;
            signal.throwIfAborted();
          }
        }
        signal.throwIfAborted();
        if (!detectorFailed) cache.frames.set(index, pose);
      }
      last = pose ? {pose, pixels} : null;
      return pose;
    };
  }

  // Compare adjacent measured lips after aligning the head by its eye line.
  // One weight for the entire contour keeps the inner and outer lips together.
  function steadyLips(data, anchors, previous) {
    if (!previous?.data) return;
    const old = previous.anchors, start = old.leftEye, end = anchors.leftEye;
    const dx = old.rightEye.x - start.x, dy = old.rightEye.y - start.y;
    const ux = anchors.rightEye.x - end.x, uy = anchors.rightEye.y - end.y;
    const length2 = dx*dx + dy*dy;
    const eyeSpan = Math.hypot(ux, uy);
    if (length2 < 1 || Math.hypot(end.x-start.x, end.y-start.y) > eyeSpan) return;
    const a = (dx*ux + dy*uy) / length2, b = (dx*uy - dy*ux) / length2;
    const band = Math.min(4, 0.04 * eyeSpan);
    const offsets = [];
    let largest = 0;
    for (const index of window.ClownPaint.lipIndices) {
      const i = 3 * index;
      const x = previous.data[i] - start.x, y = previous.data[i+1] - start.y;
      const ox = end.x + a*x - b*y - data[i], oy = end.y + b*x + a*y - data[i+1];
      largest = Math.max(largest, Math.hypot(ox, oy));
      // An expression change gets the current measurement with no delay.
      if (largest >= band) return;
      offsets.push([i, ox, oy]);
    }
    const weight = 0.7 * (1 - (largest/band)**2);
    for (const [i, ox, oy] of offsets) {
      data[i] += ox * weight;
      data[i+1] += oy * weight;
    }
  }

  function packMesh(face, previous) {
    const data = new Float32Array(face.mesh.length*3);
    face.mesh.forEach((p,i) => { data[3*i]=p.x; data[3*i+1]=p.y; data[3*i+2]=p.z; });
    steadyLips(data, face.anchors, previous);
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
    const references = faces.map(() => null);
    const gaps = faces.map(() => 0);
    let prevGray;
    const ratio = Math.min(1, 224/Math.max(source.width,source.height));
    const w = Math.max(1, Math.round(source.width*ratio)), h = Math.max(1, Math.round(source.height*ratio));
    const small = surface(w,h,true);
    small.globalCompositeOperation = 'copy';
    const allCached = cache.frames.length === source.frameCount;

    async function follow(canvas,index,signal) {
      if (allCached) return cache.frames[index];
      const gray = grayscale(canvas, small);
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
        tracks = predictions.map(({anchors,matched,support},i) => {
          if (matches.has(i)) return {...packMesh(matches.get(i), cache.frames[index-1]?.[i]), visible:true};
          const previous = last[i];
          if (references[i] && (nearEdge(previous, source.width, source.height) || nearEdge(anchors, source.width, source.height))) {
            const sx = w/source.width, sy = h/source.height;
            // A small complete face can have three independent landmark matches
            // while the area around a single eye is too small to track separately.
            const smallFullFit = support >= 3 && span(anchors)*sx < 18 && features.every(k => {
              const x = anchors[k].x*sx, y = anchors[k].y*sy;
              return Math.min(x, y, w-x, h-y) >= 4;
            });
            const estimate = smallFullFit ? anchors : gaps[i] < 3 && followPartial(references[i], previous, gray, w, h, sx, sy);
            const overlaps = estimate && [...matches.values()].some(face => window.ClownMesh.sameFace({anchors:estimate}, face));
            const show = Boolean(estimate && !overlaps);
            return {anchors:show ? estimate : previous, visible:show, partial:true, shape:references[i].shape};
          }
          const holdManual = !searchForFace && index >= referenceIndex && (!useModel || !meshFaces[i]);
          return {anchors, visible:matched || holdManual};
        });
        tracks.forEach((track,i) => {
          if (track.visible && !track.data && references[i] && (track.partial || meshFaces[i] || searchForFace)) {
            track.mouthOpacity = mouthSupport(references[i], track.anchors, gray, w, h, w/source.width, h/source.height);
          }
        });
      }
      cache.frames[index] = tracks;
      tracks.forEach((track,i) => {
        if (track.visible && !track.partial && (track.data || index === referenceIndex || !meshFaces[i])) {
          references[i] = {gray, anchors:track.anchors, shape:track.data ? track : null};
        }
        gaps[i] = track.visible ? 0 : gaps[i]+1;
      });
      last = tracks.map(t => t.anchors);
      visible = tracks.map(t => t.visible);
      prevGray = gray;
      return tracks;
    }
    return {bases, follow};
  }

  async function* renderFrames(source, {frame, photoRect, faces, body, subjects = body?.subjects || faces, signal}, movie = false) {
    signal.throwIfAborted();
    // GIF palettes are expensive on long clips. MP4 encodes full-color,
    // even-sized frames at the editor's working resolution.
    const scale = movie ? 1 : Math.min(1, 640/Math.max(frame.width,frame.height),
      Math.sqrt(32_000_000/(frame.width*frame.height*source.frameCount)));
    const dimension = n => movie ? Math.max(2, 2*Math.round(n/2)) : Math.max(1, Math.round(n*scale));
    const output = surface(dimension(frame.width), dimension(frame.height), true);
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
    // Track the whole group so a solo selection keeps its identity when people move.
    const bodySubjectIndex = body?.subject ? subjects.indexOf(body.subject) : -1;
    const styles = faces.map(face => {
      const sizes = {};
      for (const name of [...features,'cheeks']) {
        sizes[name]=(face.baseSizes[name]??1)*(face.adjustments[name]??1)*(face.adjustments.all??1);
      }
      return {...face,sizes,trackIndex:subjects.indexOf(face)};
    });
    const motion = subjects.length ? tracker(source, subjects) : null;
    const followBody = body && bodyTracker(source, body);
    for await (const {canvas, delay, index} of source.frames(signal)) {
      signal.throwIfAborted();
      paint.resetTransform();
      paint.clearRect(0,0,w,h);
      paint.scale(w/source.width,h/source.height);
      paint.drawImage(canvas,0,0);
      const tracks = motion ? await motion.follow(canvas, index, signal) : [];
      signal.throwIfAborted();
      if (followBody) {
        const pose = await followBody(canvas, index, signal, tracks[bodySubjectIndex]);
        signal.throwIfAborted();
        if (pose) window.ClownBodyArt.draw(paint, pose, body.look, body.intensity);
      }
      for (let i=styles.length-1; i>=0; i--) {
        const face = styles[i], track = tracks[face.trackIndex];
        if (!track.visible || face.intensity <= 0) continue;
        const anchors = fitPoints(motion.bases[face.trackIndex],face.anchors,track.anchors,face.rotation);
        face.sizes.mouthOpacity = track.mouthOpacity ?? 1;
        window.ClownPaint.draw(paint,anchors,face.look,face.intensity/100,face.sizes,
          unpackMesh(track.shape || track,face.geometry),canvas);
      }
      output.fillRect(x,y,w,h);
      output.drawImage(paint.canvas,x,y,w,h);
      yield {canvas:output.canvas,delay};
    }
  }

  async function encode(source, options) {
    const frames = renderFrames(source, options);
    try {
      return await window.ClownPrintEffects.encodeFrames({frameCount:source.frameCount, repeat:source.repeat,
        localPalette:true, signal:options.signal, onFrame:options.onFrame,
        async next() {
          const {value, done} = await frames.next();
          if (done) throw Error('The animation ended before the expected frame.');
          return value;
        }});
    } finally {
      await frames.return();
    }
  }

  window.ClownGifRender = {encode, renderFrames};
})();
