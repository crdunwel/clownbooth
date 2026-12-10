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

  function predict(anchors, before, after, width, height, sx, sy, previous) {
    const radius = Math.min(18, Math.max(6, Math.round(span(anchors)*sx*.6)));
    const supported = previous.profile ? features.filter(k => previous[k+'Opacity'] > 0) : features;
    const offsets = supported.map(k => patchMotion(before, after, width, height,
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
      if (reference[eye+'Opacity'] === 0) continue;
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

  // Keep visibility with the frame measurement, so a profile can turn back
  // towards the camera without permanently hiding an eye on later frames.
  function featureVisibility(face) {
    const profile = Boolean(face.profile), fallback = profile ? 0 : 1;
    return {profile, profileSpan:face.profileSpan, profileCheek:face.profileCheek,
      leftEyeOpacity:face.leftEyeOpacity ?? fallback, rightEyeOpacity:face.rightEyeOpacity ?? fallback,
      noseOpacity:face.noseOpacity ?? fallback, mouthOpacity:face.mouthOpacity ?? fallback};
  }

  function alignProfileEye(face, tracked, key) {
    const dx = tracked[key].x-face.anchors[key].x, dy = tracked[key].y-face.anchors[key].y;
    if (Math.hypot(dx,dy) > span(face.anchors)*0.42) return face;
    // Keep most of the measured pixel motion while accepting slow corrections
    // from the detector. Preserve this frame's freshly measured scale and roll.
    const shift = p => ({...p,x:p.x+dx*0.70,y:p.y+dy*0.70});
    return {...face, anchors:Object.fromEntries(features.map(k => [k,shift(face.anchors[k])])),
      profileCheek:face.profileCheek && shift(face.profileCheek)};
  }

  function packMesh(face, previous) {
    const visibility = featureVisibility(face);
    if (!face.mesh) return {anchors:face.anchors, sparse:true, ...visibility};
    const data = new Float32Array(face.mesh.length*3);
    face.mesh.forEach((p,i) => { data[3*i]=p.x; data[3*i+1]=p.y; data[3*i+2]=p.z; });
    if (visibility.mouthOpacity && previous?.mouthOpacity) steadyLips(data, face.anchors, previous);
    return {anchors:face.anchors, swapped:face.swapped, scanRotation:face.scanRotation, data, ...visibility};
  }

  function unpackMesh(track, fallback) {
    if (track.sparse) return track.profile ? track : window.ClownMesh.referenceFace();
    if (!track.data) return fallback;
    const mesh = Array.from({length:track.data.length/3}, (_,i) =>
      ({x:track.data[3*i], y:track.data[3*i+1], z:track.data[3*i+2]}));
    return {anchors:track.anchors, swapped:track.swapped, mesh};
  }

  function sceneChanged(before, after) {
    if (!before) return false;
    let sum = 0, changed = 0, samples = 0;
    for (let i = 0; i < after.length; i += 7) {
      const delta = Math.abs(before[i]-after[i]);
      sum += delta;
      if (delta > 24) changed++;
      samples++;
    }
    return sum > 32*samples && changed > 0.33*samples;
  }

  // Sample the same face-relative locations at different scales and angles.
  // This gives the matcher some appearance evidence when two people cross or
  // a cut makes their old screen coordinates meaningless.
  function appearance(anchors, gray, w, h, sx, sy) {
    const {leftEye, rightEye, nose} = anchors;
    const dx = rightEye.x-leftEye.x, dy = rightEye.y-leftEye.y;
    const down = Math.sign(dx*(nose.y-leftEye.y)-dy*(nose.x-leftEye.x)) || 1;
    const values = [];
    for (let row = -2; row <= 4; row++) for (let col = -3; col <= 3; col++) {
      const along = 0.5 + col*0.22, below = down*row*0.27;
      const x = Math.round((leftEye.x+along*dx-below*dy)*sx);
      const y = Math.round((leftEye.y+along*dy+below*dx)*sy);
      values.push(x >= 0 && x < w && y >= 0 && y < h ? gray[y*w+x] : -1);
    }
    return values;
  }

  function appearanceError(a, b) {
    if (!a || !b) return 1;
    let count = 0, sa = 0, sb = 0, aa = 0, bb = 0, ab = 0;
    for (let i = 0; i < a.length; i++) {
      if (a[i] < 0 || b[i] < 0) continue;
      count++; sa += a[i]; sb += b[i];
      aa += a[i]*a[i]; bb += b[i]*b[i]; ab += a[i]*b[i];
    }
    const energy = Math.sqrt(Math.max(0, count*aa-sa*sa)*Math.max(0,count*bb-sb*sb));
    return count >= 18 && energy > count*count*64 ? 1-(count*ab-sa*sb)/energy : 1;
  }

  // Sparse illustration fits can agree on both eyes while extrapolating very
  // different noses. Never paint the same eye pair twice on a transition.
  function overlapsFace(a, b) {
    if (window.ClownMesh.sameFace(a,b)) return true;
    const left = a.anchors, right = b.anchors;
    const small = Math.min(span(left),span(right)), large = Math.max(span(left),span(right));
    if (small < large*0.48) return false;
    const eyeCenterX = left.leftEye.x + left.rightEye.x - right.leftEye.x - right.rightEye.x;
    const eyeCenterY = left.leftEye.y + left.rightEye.y - right.leftEye.y - right.rightEye.y;
    return Math.hypot(eyeCenterX,eyeCenterY) < small*0.95;
  }

  function tracker(source, faces, discoverFaces) {
    const manual = faces.map(face => Boolean(face.manuallyPlaced));
    const bases = faces.map(face => {
      const guide = face.guideAnchors;
      if (guide && (face.detected || (face.geometry?.mesh && !face.geometry.inferred)) &&
          Math.hypot(face.anchors.nose.x-guide.nose.x, face.anchors.nose.y-guide.nose.y) < Math.max(8,span(guide)*1.4)) return guide;
      return face.anchors;
    });
    const referenceIndex = source.fitFrameIndex ?? 0;
    const placeholder = source.fitDetected === false && faces.length === 1 && !manual[0];
    const signature = JSON.stringify([bases, manual, faces.map(featureVisibility), referenceIndex, placeholder, discoverFaces]);
    let cache = trackingCache.get(source);
    if (!cache || cache.signature !== signature) {
      cache = {signature, frames:[]};
      trackingCache.set(source,cache);
    }
    const allCached = cache.frames.length === source.frameCount;
    const references = [], identities = [], gaps = [];
    let previous = [], prevGray, rotation = 0;
    const ratio = Math.min(1, 224/Math.max(source.width,source.height));
    const w = Math.max(1, Math.round(source.width*ratio)), h = Math.max(1, Math.round(source.height*ratio));
    const sx = w/source.width, sy = h/source.height;
    const small = surface(w,h,true);
    small.globalCompositeOperation = 'copy';

    if (!allCached && referenceIndex > 0 && source.fitPoster && !placeholder) {
      const posterGray = grayscale(source.fitPoster,small);
      bases.forEach((anchors,i) => { identities[i] = appearance(anchors,posterGray,w,h,sx,sy); });
    }

    async function follow(canvas,index,signal) {
      if (allCached) return cache.frames[index];
      const gray = grayscale(canvas, small);
      const cut = sceneChanged(prevGray, gray);
      const atFit = index === referenceIndex && !placeholder;
      const priorAppearance = references.map(ref => ref?.appearance);
      if (cut) references.fill(null);
      let tracks = cache.frames[index];
      if (!tracks) {
        const slots = Math.max(bases.length, previous.length);
        const predictions = Array.from({length:slots}, (_,i) => {
          const old = previous[i];
          const anchors = (atFit && bases[i]) || old?.anchors || bases[i];
          if (!old?.visible || cut || atFit) return {anchors};
          return predict(anchors, prevGray, gray, w, h, sx, sy, old);
        });
        let candidates = [];
        try {
          const search = !index || cut || atFit || index % 4 === 0;
          candidates = window.ClownPhoto?.animationFaces
            ? await window.ClownPhoto.animationFaces(canvas,signal,{search,rotation:cut ? 0 : rotation})
            : await window.ClownMesh.detect(canvas,'FRAME');
        } catch { signal.throwIfAborted(); }
        signal.throwIfAborted();
        candidates = candidates.filter((face,j) => !candidates.slice(0,j).some(other => overlapsFace(face,other)));
        const looks = candidates.map(face => appearance(face.anchors,gray,w,h,sx,sy));
        const pairs = [];
        predictions.forEach(({anchors},i) => {
          if (i >= bases.length && (!previous[i]?.visible && gaps[i] > 2 || cut || atFit)) return;
          candidates.forEach((candidate,j) => {
            const eyeSpan = Math.max(1,span(anchors)), newSpan = Math.max(1,span(candidate.anchors));
            const separation = Math.hypot(candidate.anchors.nose.x-anchors.nose.x, candidate.anchors.nose.y-anchors.nose.y);
            const local = separation/Math.max(8,eyeSpan,newSpan) + Math.abs(Math.log(newSpan/eyeSpan));
            const error = Math.min(appearanceError(priorAppearance[i],looks[j]), appearanceError(identities[i],looks[j]));
            const acquainted = Boolean(identities[i] || references[i]);
            const discontinuity = cut || (!atFit && (gaps[i] > 3 || (index < referenceIndex && !references[i])));
            // At the editor's chosen frame the four anchors define the wearer.
            // On a new shot require face-relative evidence before transferring
            // that person's edits. Other people can start their own tracks.
            if (atFit && local > 1.25) return;
            if (!atFit && acquainted && discontinuity && error > 0.40 && (cut || !overlapsFace({anchors},candidate))) return;
            const firstDetection = placeholder && i === 0 && !acquainted;
            if (!firstDetection && local > 1.75 && (i >= bases.length || error > 0.32)) return;
            const unregistered = i >= bases.length ? 0.35 : 0;
            pairs.push({i,j,cost:atFit ? local : Math.min(3,local)*0.55 + error + unregistered});
          });
        });
        const matches = new Map(), used = new Set();
        for (const {i,j} of pairs.sort((a,b) => a.cost-b.cost)) {
          if (!matches.has(i) && !used.has(j)) { matches.set(i,j); used.add(j); }
        }
        tracks = predictions.map(({anchors, matched, support},i) => {
          const j = matches.get(i), old = previous[i];
          if (atFit && i < bases.length) {
            // A hand placement is authoritative even when the detector nearby
            // has a different idea of the four points.
            const fit = faces[i], candidate = candidates[j];
            return {anchors:bases[i], visible:true, measured:true,
              scanRotation:candidate?.scanRotation ?? fit.geometry?.scanRotation,
              ...featureVisibility(fit.profile || fit.manuallyPlaced ? fit : candidate || fit)};
          }
          const ref = references[i];
          let candidate = candidates[j];
          if (!cut && ref?.profile && old?.visible && candidate && !candidate.mesh && index-ref.index <= 2) {
            const key = ref.leftEyeOpacity > ref.rightEyeOpacity ? 'leftEye' : 'rightEye';
            const eyeFit = followPartial(ref, old.anchors, gray, w, h, sx, sy);
            if (eyeFit && candidate.profile && candidate[key+'Opacity'] > 0) {
              candidate = alignProfileEye(candidate,eyeFit,key);
            } else if (eyeFit && !candidate.profile && candidate.noseOpacity !== 0) {
              // A lone sparse frontal estimate can invent a second eye on the
              // same profile. Keep the verified eye until another frame agrees.
              return {anchors:eyeFit, visible:true, partial:true, shape:ref.shape,
                ...featureVisibility(ref), mouthOpacity:ref.mouthOpacity && mouthSupport(ref,eyeFit,gray,w,h,sx,sy)};
            }
          }
          const boundary = ref && !cut && (ref.profile || nearEdge(anchors,source.width,source.height) || nearEdge(ref.anchors,source.width,source.height));
          // A four-point detector can confidently invent a second eye when a
          // real one leaves the image. Prefer matching the visible parts of the
          // last full mesh to the current pixels in that case.
          const preferPartial = boundary && ref.shape?.data && !candidate?.mesh && !candidate?.profile;
          if (candidate && !preferPartial) {
            return {...packMesh(candidate, !cut && old?.visible ? old : null), visible:true, measured:true};
          }
          if (boundary) {
            const smallFullFit = support >= 3 && span(anchors)*sx < 18 && features.every(k => {
              const x = anchors[k].x*sx, y = anchors[k].y*sy;
              return Math.min(x, y, w-x, h-y) >= 4;
            });
            const estimate = smallFullFit ? anchors : (gaps[i] || 0) < 3 &&
              followPartial(ref, old?.anchors || anchors, gray, w, h, sx, sy);
            const competes = estimate && candidates.some(face =>
              (!preferPartial || face.mesh) && overlapsFace({anchors:estimate},face));
            if (estimate && !competes) {
              if (preferPartial) candidates.forEach((face,k) => {
                if (!face.mesh && overlapsFace({anchors:estimate},face)) used.add(k);
              });
              return {anchors:estimate, visible:true, partial:true, shape:ref.shape,
                ...featureVisibility(ref), mouthOpacity:ref.mouthOpacity && Math.min(ref.mouthOpacity,mouthSupport(ref,estimate,gray,w,h,sx,sy))};
            }
          }
          if (candidate && !old?.visible) return {...packMesh(candidate), visible:true, measured:true};
          // Allow a brief model dropout between discovery scans. Manual points
          // can keep tracking longer while multiple local patches still agree.
          if (!cut && ref && matched && (manual[i] || index-ref.index <= 5) &&
              !candidates.some(face => overlapsFace({anchors},face))) {
            return {anchors, visible:true, shape:ref.shape, ...featureVisibility(ref),
              mouthOpacity:ref.mouthOpacity && Math.min(ref.mouthOpacity,mouthSupport(ref,anchors,gray,w,h,sx,sy))};
          }
          return {anchors, visible:false};
        });
        if (discoverFaces) {
          for (let j = 0; j < candidates.length; j++) {
            if (used.has(j) || tracks.some(t => t.visible && overlapsFace(t,candidates[j]))) continue;
            let i = tracks.findIndex((t,k) => k >= bases.length && !t.visible);
            if (i === -1) i = tracks.length;
            if (i >= bases.length + 8) break;
            tracks[i] = {...packMesh(candidates[j]), visible:true, measured:true};
          }
        }
        cache.frames[index] = tracks;
      }
      tracks.forEach((track,i) => {
        if (track.measured) {
          const sample = appearance(track.anchors,gray,w,h,sx,sy);
          references[i] = {gray, anchors:track.anchors, appearance:sample, shape:track.data || track.sparse ? track : null,
            ...featureVisibility(track), index};
          if (i < bases.length && (!identities[i] || atFit)) identities[i] = sample;
        }
        gaps[i] = track.visible ? 0 : (gaps[i] || 0)+1;
      });
      rotation = tracks.find(track => track.visible && track.scanRotation != null)?.scanRotation ?? (cut ? 0 : rotation);
      previous = tracks;
      prevGray = gray;
      return tracks;
    }
    return {bases, follow};
  }

  async function* renderFrames(source, {frame, photoRect, faces, body, subjects = body?.subjects || faces,
    discoverFaces = true, newFaceLook = faces[0], onFaceCount, signal}, movie = false) {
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
    const discover = discoverFaces && Boolean(faces.length);
    const motion = subjects.length ? tracker(source, subjects, discover) : null;
    let maxFaces = 0;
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
      if (onFaceCount) {
        const count = tracks.filter(t => t.visible).length;
        if (count > maxFaces) { maxFaces = count; onFaceCount(count); }
      }
      for (let i=tracks.length-1; discover && i>=subjects.length; i--) {
        const track = tracks[i];
        if (!track.visible || !newFaceLook || newFaceLook.intensity <= 0) continue;
        window.ClownPaint.draw(paint,track.anchors,newFaceLook.look,newFaceLook.intensity/100,
          featureVisibility(track),unpackMesh(track.shape || track,track.profile ? null : window.ClownMesh.referenceFace()),canvas);
      }
      for (let i=styles.length-1; i>=0; i--) {
        const face = styles[i], track = tracks[face.trackIndex];
        if (!track.visible || face.intensity <= 0) continue;
        const anchors = fitPoints(motion.bases[face.trackIndex],face.anchors,track.anchors,face.rotation);
        Object.assign(face.sizes, featureVisibility(track));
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
