(() => {
  'use strict';

  let model;
  function loadModel() {
    if (!model) {
      model = window.ClownVision.create(async (sdk, fileset) => {
        const response = await fetch(window.ClownAssets.url('assets/vision/pose_landmarker_lite.task'));
        if (!response.ok) throw Error('Body placement is unavailable.');
        return sdk.PoseLandmarker.createFromOptions(fileset, {
          baseOptions: {modelAssetBuffer: new Uint8Array(await response.arrayBuffer()), delegate: 'CPU'},
          runningMode: 'IMAGE', numPoses: 2, minPoseDetectionConfidence: 0.70, minPosePresenceConfidence: 0.75
        });
      }).catch(error => { model = null; throw error; });
    }
    return model;
  }

  const mid = (a, b) => ({x: (a.x + b.x) / 2, y: (a.y + b.y) / 2});
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const inFrame = p => p.x >= 0 && p.y >= 0 && p.x <= 1 && p.y <= 1;

  function inspect(points, width, height, faces) {
    const pixel = i => ({x: points[i].x * width, y: points[i].y * height});
    const clear = i => points[i].visibility >= 0.78 && inFrame(points[i]);
    if (![11, 12].every(clear)) return null;
    if (!faces && (![23, 24].every(clear) || ![13, 14, 25, 26].some(clear))) return null;
    const left = pixel(11), right = pixel(12);
    const shoulder = mid(left, right), hip = mid(pixel(23), pixel(24));
    const length = distance(shoulder, hip);
    const span = distance(left, right);
    if (length < Math.max(18, 0.09 * Math.min(width, height)) ||
        span < Math.max(12, length * 0.23) || span > length * 1.95) return null;

    // Visibility can be high even for an inferred nose on the back of a head.
    // Require the facial features to lie beyond a common edge, or require
    // rear-facing shoulders AND hips with the nose behind the ears in depth.
    const head = [0, 2, 5].map(i => points[i]);
    const clipped = ['x', 'y'].some(axis =>
      head.every(p => p[axis] < 0) || head.every(p => p[axis] > 1));
    const dx = hip.x - shoulder.x, dy = hip.y - shoulder.y;
    const side = (a, b) => ((a.x - b.x) * dy - (a.y - b.y) * dx) / length;
    const back = side(left, right) < -0.60 * span && side(pixel(23), pixel(24)) < -0.18 * span &&
      (points[0].z - (points[7].z + points[8].z) / 2) * width > 0.16 * span;
    const facePoints = [0, 2, 5].map(pixel);
    let visibleHip = hip, faceIndex;
    if (faces) {
      if (!head.every(p => p.visibility >= 0.65 && inFrame(p))) return null;
      // The hip estimates can fall outside an upper-body portrait. Require
      // visible chest below both measured shoulders, and end the art at its edge.
      let fraction = 1;
      if (dx) fraction = Math.min(fraction, ((dx > 0 ? width : 0) - shoulder.x) / dx);
      if (dy) fraction = Math.min(fraction, ((dy > 0 ? height : 0) - shoulder.y) / dy);
      if (fraction * length < Math.max(20, span * 0.44)) return null;
      if (!clear(13) && !clear(14) && ![23, 24].some(i => points[i].visibility >= 0.45)) return null;
      visibleHip = {x: shoulder.x + fraction * dx, y: shoulder.y + fraction * dy};

      const poseEyes = mid(facePoints[1], facePoints[2]);
      const matches = [];
      for (const [index, anchors] of faces.entries()) {
        if (!anchors) continue;
        const eyes = mid(anchors.leftEye, anchors.rightEye);
        const tolerance = Math.max(4, distance(anchors.leftEye, anchors.rightEye) * 0.90, span * 0.12);
        const error = Math.max(distance(facePoints[0], anchors.nose), distance(poseEyes, eyes)) / tolerance;
        matches.push({index, error});
      }
      matches.sort((a,b) => a.error - b.error);
      if (!matches.length || matches[0].error > 1 || (matches.length > 1 && matches[1].error - matches[0].error < 0.25)) return null;
      faceIndex = matches[0].index;
    } else if (!clipped && !back) return null;

    const arms = [[11, 13, 15], [12, 14, 16]].map(indices =>
      indices.map(i => clear(i) ? pixel(i) : null));
    return {shoulder, hip: visibleHip, span, arms, head: clipped ? null : facePoints[0], facePoints, faceIndex};
  }

  async function hasFaceAtHead(source, body) {
    // A back-facing person can look over their shoulder. Magnify the expected
    // head region for a second face check before decorating that person's back.
    const width = source.naturalWidth || source.width, height = source.naturalHeight || source.height;
    const side = Math.min(Math.max(32, body.span * 1.15), Math.max(width, height));
    const crop = document.createElement('canvas');
    crop.width = crop.height = 224;
    crop.getContext('2d').drawImage(source, body.head.x - side / 2, body.head.y - side / 2,
      side, side, 0, 0, 224, 224);
    return (await window.ClownMesh.detect(crop, 'FRAME')).length > 0;
  }

  function detectLandmarks(task, source) {
    const result = task.detect(source);
    try { return result.landmarks; }
    finally { result.close?.(); }
  }

  // A chest-up portrait can fill the model's entire view. Give the detector
  // a small margin, then test every landmark against the original photo.
  function retryChestCrop(task, source, width, height) {
    const canvas = document.createElement('canvas');
    const edge = 480;
    canvas.width = canvas.height = edge;
    const scale = edge / (1.15 * Math.max(width, height));
    const left = (edge - width * scale) / 2, top = (edge - height * scale) * 0.02;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#888';
    ctx.fillRect(0, 0, edge, edge);
    ctx.drawImage(source, left, top, width * scale, height * scale);
    return detectLandmarks(task, canvas).map(points => points.map(p => ({
      x: (p.x * edge - left) / (width * scale), y: (p.y * edge - top) / (height * scale),
      z: p.z * edge / (width * scale), visibility: p.visibility
    })));
  }

  // With measured faces, associate a torso only with the same person's nose
  // and eyes. Without them, use the stricter crop/rear-view fallback.
  async function detect(source, {faces} = {}) {
    if (faces && !faces.length) return null;
    const width = source.naturalWidth || source.width, height = source.naturalHeight || source.height;
    if (Math.min(width, height) < 48) return null;
    const task = await loadModel();
    let poses = detectLandmarks(task, source);
    if (!poses.length && faces?.length === 1 && faces[0]) {
      const eyeSpan = distance(faces[0].leftEye, faces[0].rightEye);
      if (eyeSpan > Math.min(width, height) * 0.10 && height - faces[0].nose.y > 2.4 * eyeSpan) {
        poses = retryChestCrop(task, source, width, height);
      }
    }
    let best = null;
    for (const points of poses) {
      const body = inspect(points, width, height, faces);
      if (!body && faces) continue;
      if (!body || (!faces && body.head && await hasFaceAtHead(source, body))) return null;
      if (!best || body.span > best.span) best = body;
    }
    return best;
  }

  // Each motif comes from its matching face paint. The same forms appear as
  // enamel-sized chest emblems and smaller marks following the arms.
  const styles = {
    classic:    ['button', '#d83743', '#168897', '#fff0cb'],
    pierrot:    ['tear', '#302837', '#783a59', '#f6ead9'],
    rodeo:      ['star', '#d74a37', '#215e72', '#ffdb8b'],
    harlequin:  ['diamond', '#a4274b', '#422a4b', '#ffedc8'],
    bubblegum:  ['heart', '#eb518f', '#56b8c9', '#ffefdd'],
    sunburst:   ['sun', '#e96e2f', '#d33d47', '#ffdb6e'],
    moonbeam:   ['moon', '#7961a2', '#4f689b', '#f9dda3'],
    peppermint: ['mint', '#ca3647', '#4b9584', '#fff3dc'],
    lucky:      ['clover', '#28895d', '#537147', '#f8dd89']
  };

  function disc(ctx, x, y, radius, color) {
    ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = color; ctx.fill();
  }

  function emblem(ctx, x, y, radius, style) {
    const [motif, pigment, accent, light] = style;
    ctx.save();
    ctx.translate(x, y); ctx.scale(radius, radius);
    ctx.lineJoin = 'round';
    ctx.beginPath();
    if (motif === 'heart') {
      ctx.moveTo(0, 0.95); ctx.bezierCurveTo(-1.8, -0.25, -0.7, -1.55, 0, -0.56);
      ctx.bezierCurveTo(0.72, -1.55, 1.8, -0.25, 0, 0.95);
    } else if (motif === 'tear') {
      ctx.moveTo(0, -1.2); ctx.bezierCurveTo(0.08, -0.6, 0.69, 0, 0.69, 0.37);
      ctx.bezierCurveTo(0.69, 1.29, -0.7, 1.29, -0.7, 0.37); ctx.quadraticCurveTo(-0.7, 0.03, 0, -1.2);
    } else if (motif === 'moon') {
      ctx.moveTo(0.46, -0.92); ctx.bezierCurveTo(-1.27, -1.05, -1.36, 1.37, 0.69, 0.86);
      ctx.bezierCurveTo(-0.28, 0.62, -0.48, -0.28, 0.46, -0.92);
    } else if (motif === 'diamond') {
      ctx.moveTo(0, -1.24); ctx.lineTo(0.82, 0); ctx.lineTo(0, 1.24); ctx.lineTo(-0.82, 0);
    } else if (motif === 'star' || motif === 'sun') {
      const tips = motif === 'star' ? 5 : 10;
      for (let i = 0; i < tips * 2; i++) {
        const angle = i * Math.PI / tips - Math.PI / 2, r = i % 2 ? 0.54 : 1.03;
        ctx.lineTo(r * Math.cos(angle), r * Math.sin(angle));
      }
    } else if (motif === 'clover') {
      for (let i = 0; i < 4; i++) {
        ctx.moveTo(0, 0); ctx.bezierCurveTo(-1.06, -0.48, -0.31, -1.42, 0, -0.82);
        ctx.bezierCurveTo(0.36, -1.39, 1.04, -0.54, 0, 0); ctx.rotate(Math.PI / 2);
      }
    } else {
      ctx.arc(0, 0, 0.95, 0, 2 * Math.PI);
    }
    ctx.closePath(); ctx.fillStyle = pigment; ctx.strokeStyle = light; ctx.lineWidth = 0.12;
    ctx.fill(); ctx.stroke();
    if (motif === 'mint') {
      ctx.fillStyle = light;
      for (let i = 0; i < 6; i++) {
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.quadraticCurveTo(0.26, -0.72, 0, -0.93);
        ctx.arc(0, 0, 0.93, -Math.PI / 2, -Math.PI / 2 + 0.34);
        ctx.quadraticCurveTo(0.55, -0.52, 0, 0); ctx.fill(); ctx.rotate(Math.PI / 3);
      }
    } else if (motif === 'sun' || motif === 'clover') {
      disc(ctx, 0, 0, 0.34, light);
    } else if (motif === 'button') {
      disc(ctx, 0.05, 0.18, 0.49, accent); disc(ctx, -0.22, -0.32, 0.21, light);
    } else {
      disc(ctx, -0.19, -0.22, 0.10, light);
    }
    ctx.restore();
  }

  function draw(ctx, pose, look, intensity) {
    if (!pose || !(intensity > 0)) return;
    const style = styles[look] || styles.classic;
    const {shoulder, hip, span} = pose;
    const length = distance(shoulder, hip);
    const size = Math.min(span * 0.16, length * 0.10);
    const angle = Math.atan2(shoulder.x - hip.x, hip.y - shoulder.y);
    ctx.save();
    ctx.globalAlpha *= Math.min(1, intensity) * 0.94;
    ctx.save();
    ctx.translate(shoulder.x, shoulder.y); ctx.rotate(angle);
    // Two tapered lapel flourishes meet at the central brooch.
    for (const sign of [-1, 1]) {
      ctx.save(); ctx.scale(sign, 1); ctx.beginPath();
      ctx.moveTo(span * 0.35, length * 0.065);
      ctx.quadraticCurveTo(span * 0.23, length * 0.18, size * 0.47, length * 0.31);
      ctx.quadraticCurveTo(span * 0.24, length * 0.24, span * 0.35, length * 0.065);
      ctx.fillStyle = style[2]; ctx.fill(); ctx.lineWidth = Math.max(0.7, size * 0.08);
      ctx.strokeStyle = style[3]; ctx.stroke(); ctx.restore();
    }
    emblem(ctx, 0, length * 0.30, size, style);
    emblem(ctx, 0, length * 0.56, size * 0.63, style);
    disc(ctx, 0, length * 0.71, size * 0.22, style[3]);
    ctx.restore();
    for (const [start, elbow, wrist] of pose.arms) {
      if (!elbow) continue;
      const end = wrist || elbow, base = wrist ? elbow : start;
      const armSize = Math.min(size * 0.52, distance(base, end) * 0.12);
      ctx.save(); ctx.translate(base.x, base.y); ctx.rotate(Math.atan2(end.y - base.y, end.x - base.x) - Math.PI / 2);
      const armLength = distance(base, end);
      emblem(ctx, 0, armLength * 0.38, armSize, style);
      disc(ctx, 0, armLength * 0.61, armSize * 0.34, style[2]);
      disc(ctx, 0, armLength * 0.73, armSize * 0.23, style[3]);
      ctx.restore();
    }
    ctx.restore();
  }

  window.ClownBodyArt = {detect, draw};
})();
