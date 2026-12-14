(() => {
  'use strict';

  const base = 'assets/vision/';
  const url = file => window.ClownAssets?.url(base + file) ?? new URL(base + file, document.baseURI).href;
  let sdkPromise, initialization = Promise.resolve();
  function load() {
    if (!sdkPromise) sdkPromise = import(url('vision.mjs')).then(sdk => ({
      sdk, fileset: { wasmLoaderPath: url('vision-loader.js'), wasmBinaryPath: url('vision.wasm') }
    })).catch(error => { sdkPromise = null; throw error; });
    return sdkPromise;
  }
  // MediaPipe creates a temporary global ModuleFactory while each task initializes.
  function create(factory) {
    const next = initialization.then(load).then(({ sdk, fileset }) => factory(sdk, fileset));
    initialization = next.catch(() => {});
    return next;
  }
  window.ClownVision = { load, create };

  // Keep each model call (including animation and webcam) at its original cost.
  // Still photos can combine more people from overlapping views.
  const perViewLimit = 8, initialStillBatch = 12, stillFaceLimit = 24;
  const engines = new Map();
  let weights, lastTimestamp = -1;
  function model(mode) {
    if (!engines.has(mode)) {
      const task = create(async (sdk, fileset) => {
        if (!weights) weights = fetch(url('face_landmarker.task')).then(response => {
          if (!response.ok) throw Error('Face mesh unavailable.');
          return response.arrayBuffer();
        }).catch(error => { weights = null; throw error; });
        return sdk.FaceLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetBuffer: new Uint8Array(await weights), delegate: 'CPU' },
          runningMode: mode, numFaces: perViewLimit, outputFaceBlendshapes: true,
          outputFacialTransformationMatrixes: true
        });
      });
      engines.set(mode, task);
      task.catch(() => { if (engines.get(mode) === task) engines.delete(mode); });
    }
    return engines.get(mode);
  }

  const features = ['leftEye', 'rightEye', 'nose', 'mouth'];
  function average(mesh, indices) {
    let x = 0, y = 0;
    for (const i of indices) { x += mesh[i].x; y += mesh[i].y; }
    return { x: x / indices.length, y: y / indices.length };
  }
  function faceFromMesh(mesh, categories = [], pose = null) {
    const right = average(mesh, [33, 133, 159, 145]);
    const left = average(mesh, [263, 362, 386, 374]);
    const swapped = left.x < right.x;
    const scores = Object.fromEntries(categories.map(item => [item.categoryName, item.score]));
    return {
      anchors: { leftEye: swapped ? left : right, rightEye: swapped ? right : left,
        nose: { x: mesh[1].x, y: mesh[1].y }, mouth: average(mesh, [13, 14]) },
      mesh, swapped, pose,
      blinkLeft: scores[swapped ? 'eyeBlinkLeft' : 'eyeBlinkRight'] || 0,
      blinkRight: scores[swapped ? 'eyeBlinkRight' : 'eyeBlinkLeft'] || 0,
      smile: Math.max(scores.mouthSmileLeft || 0, scores.mouthSmileRight || 0),
      jawOpen: scores.jawOpen || 0
    };
  }

  // Bilateral vertex partners in the bundled model's canonical 468-point
  // geometry, followed by the iris centers and their four rim points. A
  // reflected measurement must exchange these indices as well as image x.
  const mirroredVertex = [
    0,1,2,248,4,5,6,249,8,9,10,11,12,13,14,15,16,17,18,19,
    250,251,252,253,254,255,256,257,258,259,260,261,262,263,264,265,266,267,268,269,
    270,271,272,273,274,275,276,277,278,279,280,281,282,283,284,285,286,287,288,289,
    290,291,292,293,294,295,296,297,298,299,300,301,302,303,304,305,306,307,308,309,
    310,311,312,313,314,315,316,317,318,319,320,321,322,323,94,324,325,326,327,328,
    329,330,331,332,333,334,335,336,337,338,339,340,341,342,343,344,345,346,347,348,
    349,350,351,352,353,354,355,356,357,358,359,360,361,362,363,364,365,366,367,368,
    369,370,371,372,373,374,375,376,377,378,379,151,152,380,381,382,383,384,385,386,
    387,388,389,390,164,391,392,393,168,394,395,396,397,398,399,175,400,401,402,403,
    404,405,406,407,408,409,410,411,412,413,414,415,416,417,418,195,419,197,420,199,
    200,421,422,423,424,425,426,427,428,429,430,431,432,433,434,435,436,437,438,439,
    440,441,442,443,444,445,446,447,448,449,450,451,452,453,454,455,456,457,458,459,
    460,461,462,463,464,465,466,467,3,7,20,21,22,23,24,25,26,27,28,29,
    30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,
    50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,
    70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,
    90,91,92,93,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,
    111,112,113,114,115,116,117,118,119,120,121,122,123,124,125,126,127,128,129,130,
    131,132,133,134,135,136,137,138,139,140,141,142,143,144,145,146,147,148,149,150,
    153,154,155,156,157,158,159,160,161,162,163,165,166,167,169,170,171,172,173,174,
    176,177,178,179,180,181,182,183,184,185,186,187,188,189,190,191,192,193,194,196,
    198,201,202,203,204,205,206,207,208,209,210,211,212,213,214,215,216,217,218,219,
    220,221,222,223,224,225,226,227,228,229,230,231,232,233,234,235,236,237,238,239,
    240,241,242,243,244,245,246,247,473,476,475,474,477,468,471,470,469,472,
  ];

  function unreflectFace(face, width, height, mirrorWidth, mirrorHeight, left=0, top=0) {
    const sx=width/mirrorWidth, sy=height/mirrorHeight;
    const mesh=mirroredVertex.map(i=>{
      const p=face.mesh[i];
      return {x:left+width-p.x*sx,y:top+p.y*sy,z:p.z*sx};
    });
    return {...faceFromMesh(mesh),blinkLeft:face.blinkRight,blinkRight:face.blinkLeft,
      smile:face.smile,jawOpen:face.jawOpen};
  }

  function readFaces(result, x, y, w, h) {
    return result.faceLandmarks.filter(mesh => mesh.length === 478).map((mesh, i) => faceFromMesh(
      mesh.map(p => ({ x: x + p.x * w, y: y + p.y * h, z: p.z * w })),
      result.faceBlendshapes[i]?.categories, result.facialTransformationMatrixes[i]?.data
    ));
  }
  function eyeSpan(face) {
    const { leftEye, rightEye } = face.anchors;
    return Math.hypot(rightEye.x - leftEye.x, rightEye.y - leftEye.y);
  }
  function sameFace(a, b) {
    const d = Math.min(eyeSpan(a), eyeSpan(b));
    return Math.hypot(a.anchors.nose.x - b.anchors.nose.x, a.anchors.nose.y - b.anchors.nose.y) < 0.85 * d;
  }

  // A tilted face-sized oval in source coordinates. Using the same four anchors
  // here also handles portraits that were placed by hand or with the basic detector.
  function tapDistance(anchors, point) {
    const {leftEye, rightEye} = anchors;
    const dx = rightEye.x - leftEye.x, dy = rightEye.y - leftEye.y;
    const spanSquared = dx * dx + dy * dy;
    if (spanSquared < 1) return Infinity;
    const x = point.x - (leftEye.x + rightEye.x) / 2;
    const y = point.y - (leftEye.y + rightEye.y) / 2;
    const across = (x * dx + y * dy) / spanSquared;
    const down = (y * dx - x * dy) / spanSquared;
    return Math.hypot(across / 1.25, (down - 0.22) / 1.65);
  }

  function faceAtPoint(faces, point) {
    let closest = null, bestDistance = 1;
    for (const face of faces) {
      const distance = tapDistance(face.anchors, point);
      if (distance <= bestDistance) {
        closest = face;
        bestDistance = distance;
      }
    }
    return closest;
  }

  async function detectAt(source, point, knownFaces = [], signal) {
    signal?.throwIfAborted();
    const width = source.videoWidth || source.naturalWidth || source.width;
    const height = source.videoHeight || source.naturalHeight || source.height;
    if (!width || !height || !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
        point.x < 0 || point.y < 0 || point.x >= width || point.y >= height) return null;
    const task = await model('IMAGE');
    signal?.throwIfAborted();
    const short = Math.min(width, height);
    const distanceToTap = f => Math.hypot(f.anchors.nose.x - point.x, f.anchors.nose.y - point.y);
    const nearby = [...knownFaces].sort((a, b) => distanceToTap(a) - distanceToTap(b))[0];
    const localSide = nearby ? eyeSpan(nearby) * 7.5 : short * 0.12;
    const sides = [localSide, short * 0.12, short * 0.06, short * 0.25, short * 0.5, short, 32];
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext('2d');
    let best = null, bestDistance = 1;
    // A tight crop can separate overlapping faces. Larger fields of view cover
    // taps on close-ups. Outside the image, pad the crop to keep the tap centered.
    async function scan(size, shiftX = 0, shiftY = 0, mirror = false) {
      await new Promise(resolve => setTimeout(resolve, 0));
      signal?.throwIfAborted();
      const side = Math.max(24, Math.round(size));
      const x = Math.round(point.x + shiftX * side - side / 2);
      const y = Math.round(point.y + shiftY * side - side / 2);
      ctx.fillStyle = '#a5a5a5';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.save();
      if (mirror) { ctx.translate(canvas.width,0); ctx.scale(-1,1); }
      ctx.drawImage(source, x, y, side, side, 0, 0, canvas.width, canvas.height);
      ctx.restore();
      const result=task.detect(canvas);
      const faces = mirror
        ? readFaces(result,0,0,canvas.width,canvas.height).map(f=>
          window.ClownPhoto.profileFromMesh(unreflectFace(f,side,side,canvas.width,canvas.height,x,y),width,height))
          .filter(f=>f.profile && f.profileSpan>=Math.max(10,side*.05))
        : readFaces(result,x,y,side,side);
      for (const face of faces) {
        if (Object.values(face.anchors).some(p => p.x < 0 || p.y < 0 || p.x >= width || p.y >= height)) continue;
        if (knownFaces.some(existing => sameFace(existing, face))) continue;
        const distance = mirror ? distanceToTap(face)/face.profileSpan : tapDistance(face.anchors, point);
        if (distance <= bestDistance) {
          best = face;
          bestDistance = distance;
        }
      }
    }
    for (const side of new Set(sides.map(Math.round))) await scan(side);
    // Moving the crop a fraction of a face can separate a partly obscured
    // head from its neighbor. Each candidate must still contain the original tap.
    if (!best) {
      for (const [dx, dy] of [[0, -0.1], [-0.1, -0.08], [0.1, -0.08], [0, 0.1]]) {
        await scan(localSide, dx, dy);
        if (best) break;
      }
    }
    if (!best && window.ClownPhoto?.profileFromMesh) {
      await scan(nearby ? localSide : short*.62, 0, 0, true);
    }
    return best;
  }
  // A box supplied by an independent detector is a better crop than a second
  // uniform grid. Keep all 478 points in the original photograph's coordinates.
  async function detectInBox(source, box, signal, mirrored = false) {
    const task = await model('IMAGE');
    signal.throwIfAborted();
    const side = 1.25 * Math.max(box.width, box.height);
    const x = box.x + (box.width - side)/2, y = box.y + (box.height - side)/2;
    const crop = document.createElement('canvas');
    crop.width = crop.height = 256;
    const ctx = crop.getContext('2d');
    if (mirrored) { ctx.translate(crop.width,0); ctx.scale(-1,1); }
    ctx.drawImage(source,x,y,side,side,0,0,crop.width,crop.height);
    const result = task.detect(crop);
    return mirrored ? readFaces(result,0,0,crop.width,crop.height)
      .map(f => unreflectFace(f,side,side,crop.width,crop.height,x,y)) : readFaces(result,x,y,side,side);
  }

  function offsets(full, size, limit) {
    const count = Math.min(limit, Math.ceil((full - size) / (0.78 * size)) + 1);
    return Array.from({ length: count }, (_, i) => count === 1 ? 0 : (full - size) * i / (count - 1));
  }

  async function detect(source, mode = 'IMAGE', timestamp = performance.now(), signal,
    maxFaces = mode === 'IMAGE' ? stillFaceLimit : perViewLimit) {
    signal?.throwIfAborted();
    const width = source.videoWidth || source.naturalWidth || source.width;
    const height = source.videoHeight || source.naturalHeight || source.height;
    if (!width || !height) return [];
    const video = mode === 'VIDEO';
    const task = await model(video ? 'VIDEO' : 'IMAGE');
    signal?.throwIfAborted();
    if (video) {
      lastTimestamp = Math.max(Number.isFinite(timestamp) ? timestamp : performance.now(), lastTimestamp + 1);
      return readFaces(task.detectForVideo(source, lastTimestamp), 0, 0, width, height)
        .sort((a, b) => eyeSpan(b) - eyeSpan(a));
    }
    const faces = readFaces(task.detect(source), 0, 0, width, height);
    if (mode === 'IMAGE') {
      for (const face of faces) face.fromFullFrame = true;
    }
    const short = Math.min(width, height);
    const long = Math.max(width, height);
    const group = mode === 'GROUP';
    const largestSpan = () => Math.max(0, ...faces.map(eyeSpan));
    if ((mode === 'IMAGE' || group) && short >= 160 && (group || faces.length !== 1 || largestSpan() <= short * 0.29)) {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      async function scan(tile, limit) {
        canvas.width = canvas.height = Math.min(384, Math.round(tile));
        for (const top of offsets(height, tile, limit)) {
          // Yield between rows so manual navigation and replacement uploads stay responsive.
          await new Promise(resolve => setTimeout(resolve, 0));
          signal?.throwIfAborted();
          for (const left of offsets(width, tile, limit)) {
            ctx.drawImage(source, left, top, tile, tile, 0, 0, canvas.width, canvas.height);
            const candidates = readFaces(task.detect(canvas), left, top, tile, tile);
            for (const face of candidates) {
              if (!faces.some(existing => sameFace(existing, face))) faces.push(face);
              if (faces.length >= maxFaces) return;
            }
          }
        }
      }
      if (short >= 260 && faces.length < maxFaces) await scan(Math.min(short, Math.max(220, short * 0.68)), 5);
      // Small faces in a full-length group can occupy only a few pixels of the
      // model's input. Sample closer when the wide view has no prominent face.
      if (faces.length < maxFaces && (group || largestSpan() < short * 0.10)) {
        const tile = Math.min(short, Math.max(72, short * (group ? 0.16 : 0.21), long / (group ? 7 : 5.7)));
        await scan(tile, group ? 9 : 7);
      }
    }
    if (faces.length === 1 && (mode === 'IMAGE' || group) && short >= 100 && eyeSpan(faces[0]) < 8) {
      // Text or a fold can occasionally fit a face on one tiny tile. Verify
      // that the mesh localizes again in a differently framed close crop.
      const face = faces[0], a = face.anchors, side = 7*eyeSpan(face);
      const left = (a.leftEye.x+a.rightEye.x-side)/2;
      const top = (a.leftEye.y+a.mouth.y-side)/2;
      const patch = document.createElement('canvas');
      patch.width = patch.height = 160;
      patch.getContext('2d').drawImage(source,left,top,side,side,0,0,160,160);
      signal?.throwIfAborted();
      const confirmed = readFaces(task.detect(patch),left,top,side,side);
      if (!confirmed.some(other=>sameFace(face,other))) return [];
    }
    // Newcomers must not change the initially selected face or the looks
    // assigned by index to people the original scan already found.
    const bySize = (a,b) => eyeSpan(b)-eyeSpan(a);
    if (faces.length <= perViewLimit) return faces.sort(bySize);
    return faces.slice(0,perViewLimit).sort(bySize).concat(
      faces.slice(perViewLimit,initialStillBatch).sort(bySize),
      faces.slice(initialStillBatch).sort(bySize));
  }

  function orientFace(face) {
    const {leftEye, rightEye, mouth} = face.anchors;
    const dx = rightEye.x-leftEye.x, dy = rightEye.y-leftEye.y;
    if (dx*(mouth.y-leftEye.y)-dy*(mouth.x-leftEye.x) < 0) {
      [face.anchors.leftEye,face.anchors.rightEye] = [rightEye,leftEye];
      [face.blinkLeft,face.blinkRight] = [face.blinkRight,face.blinkLeft];
      face.swapped = !face.swapped;
    }
    return face;
  }

  // Some rotated portraits yield a confident but anatomically wrong upright
  // mesh. Agreeing measurements after a quarter turn help distinguish these
  // from real arrivals. Between discovery frames reuse the last useful angle.
  async function animationDetect(source, {search=false,rotation=0} = {}, signal) {
    const task = await model('IMAGE');
    signal?.throwIfAborted();
    const {width,height} = source;
    const angles = [...new Set(search ? [rotation,0,90,-90,180] : [rotation,0])];
    let canvas;
    const groups = [];
    for (const angle of angles) {
      let input = source, inverse = point => point;
      if (angle) {
        const scale = Math.min(1,512/Math.max(width,height));
        const quarter = Math.abs(angle) === 90;
        canvas ||= document.createElement('canvas');
        canvas.width = Math.max(1,Math.round(scale*(quarter ? height : width)));
        canvas.height = Math.max(1,Math.round(scale*(quarter ? width : height)));
        const ctx = canvas.getContext('2d');
        ctx.translate(canvas.width/2,canvas.height/2);
        ctx.rotate(angle*Math.PI/180);
        ctx.scale(scale,scale);
        ctx.drawImage(source,-width/2,-height/2);
        const cos = Math.round(Math.cos(angle*Math.PI/180)), sin = Math.round(Math.sin(angle*Math.PI/180));
        inverse = p => {
          const x = (p.x-canvas.width/2)/scale, y = (p.y-canvas.height/2)/scale;
          const result = {x:width/2+cos*x+sin*y,y:height/2-sin*x+cos*y};
          if (p.z !== undefined) result.z = p.z/scale;
          return result;
        };
        input = canvas;
      }
      const detected = readFaces(task.detect(input),0,0,input.width,input.height);
      for (const observation of detected) {
        orientFace(observation);
        const {leftEye,rightEye} = observation.anchors;
        const roll = Math.abs(Math.atan2(rightEye.y-leftEye.y,rightEye.x-leftEye.x));
        if (angle) {
          observation.mesh = observation.mesh.map(inverse);
          for (const key of features) observation.anchors[key] = inverse(observation.anchors[key]);
        }
        observation.scanRotation = angle;
        const choice = {face:observation,roll};
        const group = groups.find(g => g.some(other => sameFace(observation,other.face)));
        if (group) group.push(choice);
        else groups.push([choice]);
      }
      if (search && angle !== angles.at(-1)) {
        await new Promise(resolve => setTimeout(resolve,0));
        signal?.throwIfAborted();
      }
    }
    const faces = [];
    for (const group of groups) {
      // A new face seen in a rotated view needs an independent observation.
      // An already confirmed orientation can continue on its own between scans.
      if (!group.some(c => c.face.scanRotation === 0 || c.face.scanRotation === rotation) && group.length < 2) continue;
      function cost(candidate) {
        let agreement = 0;
        const {anchors} = candidate.face;
        for (const other of group) {
          const d = Math.max(1,eyeSpan(candidate.face));
          const error = features.reduce((sum,key) => sum + Math.hypot(anchors[key].x-other.face.anchors[key].x,
            anchors[key].y-other.face.anchors[key].y),0)/(4*d);
          agreement += Math.max(0,1-2*error);
        }
        return candidate.roll - 1.5*agreement;
      }
      group.sort((a,b) => cost(a)-cost(b));
      faces.push(group[0].face);
    }
    return faces.sort((a,b) => eyeSpan(b)-eyeSpan(a)).slice(0,8);
  }

  function closeVideo() {
    const task = engines.get('VIDEO');
    engines.delete('VIDEO');
    if (task) task.then(engine => engine.close()).catch(() => {});
  }

  function warp(face, edited) {
    if (face?.mesh?.length !== 478 || !edited || !face.anchors) return null;
    const src = features.map(k => face.anchors[k]);
    const dst = features.map(k => edited[k]);
    if (![...src, ...dst].every(p => p && Number.isFinite(p.x) && Number.isFinite(p.y))) return null;
    if (src.every((p, i) => p.x === dst[i].x && p.y === dst[i].y)) return face.mesh;
    const mean = points => ({ x: points.reduce((v,p) => v+p.x,0)/4, y: points.reduce((v,p) => v+p.y,0)/4 });
    const a = mean(src), b = mean(dst);
    let variance = 0, dot = 0, cross = 0;
    for (let i = 0; i < 4; i++) {
      const x = src[i].x - a.x, y = src[i].y - a.y, u = dst[i].x - b.x, v = dst[i].y - b.y;
      variance += x*x + y*y; dot += x*u + y*v; cross += x*v - y*u;
    }
    if (variance < 1e-10) return null;
    const cos = dot/variance, sin = cross/variance, scale = Math.hypot(cos,sin);
    const rigid = p => ({ x: b.x + (p.x-a.x)*cos - (p.y-a.y)*sin, y: b.y + (p.x-a.x)*sin + (p.y-a.y)*cos });
    const delta = src.map((p,i) => { const q = rigid(p); return { x: dst[i].x-q.x, y: dst[i].y-q.y }; });
    // Similarity exactly preserves whole-face rotation and scale. Inverse-distance residuals
    // let an edited feature carry its immediate neighbors without a seam between controls.
    return face.mesh.map(p => {
      const q = rigid(p);
      let dx = 0, dy = 0, sum = 0;
      for (let i=0; i<4; i++) {
        const d2 = (p.x-src[i].x)**2 + (p.y-src[i].y)**2;
        if (d2 < variance*1e-14) return { ...dst[i], z: p.z * scale };
        const weight = 1/(d2*d2);
        sum += weight; dx += delta[i].x*weight; dy += delta[i].y*weight;
      }
      return { x: q.x + dx/sum, y: q.y + dy/sum, z: p.z*scale };
    });
  }

  // Neutral 478-point template measured on the included 1000px public-domain sample.
  // Signed 16-bit eighth-pixels pack the three axes. Decode only for manual/sample use.
  const referencePacked =
    'lw1lFGn+Jw3XEbL8aw13EmD+tQzfD3r9GQ05EW78IA1xEJ78SA17Dhb+dgmwDXQBUg11DFf+Tg2ACx3+Sg1fCIH+nA2dFIT+pg3QFMH+' +
    'rw33FCD/rA0EFTH/qg1MFTD/rg2kFRv/tA37FUL/zg2aFvr/PQ0rEgr91QwuEgL+Kwj2CqEEKwtMDoUAkQpfDq0ABApcDvQAWQnrDZ8B' +
    'qgslDnMA5wlLDFAApgppDCYATwlkDKQABAmoDP0AEAlbDgsC4QtcFyQBRwlwDbEBJQjiDTIFkQjSDcQC2wotETEA8ww+FKL+HA3KFPj+' +
    'dwxrFCn/IQyfFLX/tAzPFFH/XwzbFM//ZAtxFegAsAzVEdL8jgw3EZr8UggiDEgB9QuCD7z/tAueEab+uAtBEdP+XQkZEVYBnQx9EPD8' +
    'QAmUC8b/ngi5C3oAgAjlCSED+Qs2DMb+VQu6DD8A+grXFBsBOAn6E18HIwz+EdT+iAwwEqj+vgsAFecA2wv7FKcAaQhNC88AzAvrEQT/' +
    'VQqsCy7/KwogCwP/Mgq6CAoAbwiXCswBKArlCXb/JwjOC94BJghsCygDAw2KFLr+lgyhFDT/Pwy7FLL/TgwhEur+zgv+FMIA/QsaFVcA' +
    '7Qv7FJ8APAzFEej9eQzuFPH/zgzrFJ7/Mw3xFFH/Ew2QFhoAEQ3qFWf/Dw2SFUj/Gg1BFWD/MA35FGH/cwz2FPn/UwwVFe7/OAw+FeL/' +
    'JgxtFQkAcAuzE+//mQi2ECMIVA1ZEuf9Ngz5FFYAFwwMFVAAnwxrEqz+EQxREnL/kgxPEqT+ZAvcDx4AewpSEIQAtQuOETj/JgkrCYMB' +
    'FQkhCpkADAkPC+H/1gvXFZgAqgtUC3T+oAvmCbL+nQt8CAT/mAk6DlABsAjUDosC+Av7DXkAtgj4DK4BTQwrD2b/4AtfEfH9TwhED28D' +
    '6ghdD/ABfgmoDzYBgwqKD7UAUAs+D2MA4Qv5Dg4A0QySDnj+eAi1EF4DagjmDA4C+gwnEiP9/wsvEIj/QQjBDWcHTwyzDtj/vwuXEd3/' +
    'GQl0Dd0B7gvyECf+2ghLEvEH/Au5DZ8AOwyhEG795Qm4FdADIApRFg8FVwi6EMgFXgnNFLIEIQiMDFsE0wvwF6EBHw1XEvv9jAupEOX/' +
    'WAjmDYUD+gn7DfoAfAoCDrsA6ws4FX0AvAgIEqYD3wzXGL0BYAvRFzMDyQoxFwQESA3mCT7+Cw4BGVYBAgvuDZgAggvTDZkA1wvHDaYA' +
    'Owi/DMcCYwstDXQA1wrxDGsASwrfDI0AyAn1DNEAfgkgDRkBHAg3DCwGqAncDT0Bfw0bE4z+4wtUE4L/FAzeEY/+vwweE7/+VA2dDXX+' +
    'gQqWFhgDIws9F2QCvQxxGOEApwlSFU0GzAuBDYwAgAx+D3T+8Q2dGIMACQxlGGACnQgtEsYFyAz3FKr/qAwmFaL/lAxnFZP/hwy3FbP/' +
    'YQxCFkkAHwznFD8AAQzdFEcA6AvPFE4AIgs7FIIAQwl5EjICkAzTDvn+SAxMDfj/8QtNDVYAOgzyFFQAZAn+E1AD0gynDQ//HgzLFsEA' +
    'Lw3ODyL9wgxHD+P9OQ0zD6D9KAxmEKD+3g0EGBsA2A1GFw8A7gwsF1MA5AqdFW0BUQsaEiAAdQtIFh4BHgr7EasA3ArIEmAA1wkLE1gB' +
    'wQzgF3kA9wu5EC//gwr8FTYCNAu1FsMBbArYFIsB+QgkE+wD6QnMFFYC6giJE5EFjQqvE9IARwzPDwj/CwyoEcr92gvSEYr+LAw/EUD9' +
    'pguYDNH/hAokDNj/nAkJDBMAAAklDIIAsQhzDAgB4AigDTECKwhOD40FTAmuDq0B0gnpDi0BjArlDsQAQwu6DoIA0guGDlIALgxZDjIA' +
    'cgg4D/4H9QsEEtz+ZgwWEAj+Vwy0ETX9vAwJEmv9awzNEYf9Kgw7Egz/zwwbEj799QxEEv/9JwzIDXUAcgwHDgIAmwxKDoj/WwlJDV0B' +
    '7gj+DHABvA3cDz39TRKdDbv/4w0mEtT9+xSzCgQCZxA7Dmr/EhFODln/vRFHDmv/lhLZDcz/yw8UDpP/lxE6DOf+vBBaDAn/UhJVDAX/' +
    'wBKZDD3/JhNFDhQAMhB8F10AjhJfDeP/PxW8DYoC+hPADY8AtBAnERj/Sw40FFv+Rw7BFLf+/w5hFJX+iw+QFOz+2w7GFNL+Xg/JFCb/' +
    'lBByFef/qA3QEaz8tg03EWv8rhMgDDL/XQ93DwL/Sw+WEfj9WQ87ER/+thINEYL/tQ13ELX8DhKNC1D+BBO1C6n+BxSWCcYA0g47DEn+' +
    'AxCrDFn/ARHPFOH/5hQhFPYE2A71EVX+Zw4oEmj+RhDhFNn/KBDgFLr/XBNIC+D+Vw/lEVr+sBCrCy3+yRAeC/z9/BB4CK3+qBNkCq3/' +
    '2xC+CUn+DhTIC6f/fhRBC8IASg6CFHT+6w6WFKr+dA+tFPv+tg4YEoL+OxDhFMn/7Q8HFYb/FxDiFLn/gQ60EXH9UA/cFFL/0w7hFCj/' +
    'Rg7sFA//mA6OFtz/cQ7nFST/Yw6QFQL/VQ45FRv/Qg75FCD/UQ/pFFv/bw8FFVD/jQ8zFT3/qQ9hFVb/FRCqEwX/mhWxEHAFtA/nFI7/' +
    'zA/4FIf/UQ5pEmz+JQ9NEuv+XA5NEmb+HBDODyf/MxFGEDb/ew+JEX/+tRLXCJX/cxLrCeL+RRIIC1f+CBDfFcf/Cw9VC+79GA/OCRT+' +
    'Kw9TCFT+RhIhDpr/1BPBDl8Aag/vDbH/WhPuDK3/1Q4gD9D+3w5WEWP9hxQuD/0AWRNID+f/eRKVD3v/MxF6D2P/OxAyD2H/fQ/rDkz/' +
    '3A2LDjj+VRSuEO8A3xPZDN//hw0hEgT9RA8mENX+uhWVDZsE5w6lDj//kg+TEST/5RJjDfj/7A7qEJf9XRVdEl4FaQ+vDdD/VA6cEAb9' +
    'GRPoFQECShOPFjoDKhW0ECQD7hPzFJIC6hRhDNABaRAbGMYAjQ1QEuj94g+hEAn/iRTSDR0BphHhDXf/GRHrDWX/ChAeFZv/OBQKElAB' +
    'VQ/yGEUBWRESGAUCPxJ0F4cCghDaDXX/9w/DDZ3/mQ+4Dcf/XRSrDGwAFhAcDXP/sBDfDD//SRHRDC//1xHpDEP/NhIWDW//fhX7C28D' +
    'CBLEDZr/bQ9ME9D+1A7TERT+Sw4ZE3X+OxLGFqQBXRF0Fz8BPw+MGGwAKhSJFSMEoQ9yDaf/SQ54Dw/+ZBCXGIAB9RQ9Ej4D0w7rFDT/' +
    '7Q4gFSn/CQ9lFRL/Hg+wFSz/ZQ9HFrL/yQ/VFG//3w/FFGL/9Q+5FFj/nxA2FF//NxN6Ej0AVQ7JDpD+4A5DDXL/Xg9BDZP/sQ/eFIv/' +
    'bxMRFFUBAQ6eDb3+1Q/eFhYAzQ1ED639zQ5dEB3+1w45FwAAShGuFUAAKxAVEjz/oxBbFjEAtxH3EUL/0BDDEkP/ShIKE73/GQ/0FwwA' +
    'Ng+xEIr+7BEeFtkAFhHYFrUAuhHcFB8AFxQwE7UBmxLiFKwAphSnEysDVRGtE4H/ww7FD3n+qA6aEUn9Fw/MEfb9UA44Edr8gQ+VDBf/' +
    'uRAbDMn+xxH9C63+lRIaDNH+HxNnDCX/WxOQDSwASRU4D9cCwxKaDtX/DhLTDpL/JxHVDnP/SxCrDnj/ng94Don/IA9ODo3/txUcDzgF' +
    'GA/9EUv+Qw4OEKH9Jw6rEeP84g0AEjz9Mw7DETP98w42EpT+vA0TEhb9vg1CEt79Kw+7Dcj/vw78DX//dA4/Dhv/aBI8DaH//hLxDJf/' +
    'egpmDc0AJgtjDcwAdQrMDM0A1AlpDcwAgQoGDswAPRFUDZ//7hFTDZ//ORG3DJ//ihBTDZ//OxHzDZ//';
  let reference;
  function referenceFace() {
    if (!reference) {
      const bytes = Uint8Array.from(atob(referencePacked), c => c.charCodeAt(0));
      const view = new DataView(bytes.buffer);
      const mesh = Array.from({ length: 478 }, (_, i) => ({
        x: view.getInt16(i * 6, true) / 8000,
        y: view.getInt16(i * 6 + 2, true) / 8000,
        z: view.getInt16(i * 6 + 4, true) / 8000
      }));
      reference = { ...faceFromMesh(mesh), inferred: true };
    }
    return reference;
  }

  window.ClownMesh = { stillFaceLimit, initialStillBatch, detect, animationDetect, unreflectFace, detectInBox, detectAt, faceAtPoint, sameFace, warp, referenceFace, closeVideo };
})();
