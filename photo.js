(() => {
  'use strict';

  const maxEdge = 2400;

  async function load(file) {
    if (!(file instanceof Blob) || !file.size) {
      throw new Error('Choose a photo to open.');
    }
    // Restrict inputs to raster images so even an SVG with linked resources
    // cannot cause network requests while processing an upload.
    const formats = /^(image\/(jpeg|pjpeg|png|x-png|webp|gif|avif|bmp|x-ms-bmp|heic|heif))$/i;
    const extensions = /\.(jpe?g|jfif|png|webp|gif|avif|bmp|heic|heif)$/i;
    if (!(formats.test(file.type) || (!file.type && extensions.test(file.name || '')))) {
      throw new Error('Choose a JPG, PNG, WebP, or GIF.');
    }

    const image = new Image();
    // A data URL also works when the editor is opened directly from disk in
    // WebKit. The browser's image decoder applies the camera's EXIF rotation.
    await new Promise((resolve, reject) => {
      const reader = new FileReader();
      const fail = () => reject(new Error('Couldn’t open that photo. Try a JPG, PNG, WebP, or GIF.'));
      image.onload = resolve;
      image.onerror = fail;
      reader.onerror = fail;
      reader.onabort = fail;
      reader.onload = () => { image.src = reader.result; };
      reader.readAsDataURL(file);
    });
    const scale = Math.min(1, maxEdge / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  function template(x, y, span) {
    return {
      leftEye: { x: x - span * 0.5, y },
      rightEye: { x: x + span * 0.5, y },
      nose: { x, y: y + span * 0.65 },
      mouth: { x, y: y + span * 1.07 },
    };
  }

  // A summed-area table makes the mean brightness of a rectangle a constant
  // time lookup, even as we try different distances between the eyes.
  function brightnessReader(image) {
    const { data, width, height } = image;
    const stride = width + 1;
    const table = new Float64Array(stride * (height + 1));
    const squared = new Float64Array(table.length);
    for (let y = 0; y < height; y++) {
      let row = 0;
      let rowSquares = 0;
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const gray = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
        row += gray;
        rowSquares += gray * gray;
        const dest = (y + 1) * stride + x + 1;
        table[dest] = table[dest - stride] + row;
        squared[dest] = squared[dest - stride] + rowSquares;
      }
    }
    return (cx, cy, rx, ry, deviation = false) => {
      const x0 = Math.max(0, Math.min(width - 1, Math.round(cx - rx)));
      const x1 = Math.min(width, Math.max(x0 + 1, Math.round(cx + rx)));
      const y0 = Math.max(0, Math.min(height - 1, Math.round(cy - ry)));
      const y1 = Math.min(height, Math.max(y0 + 1, Math.round(cy + ry)));
      const area = (x1 - x0) * (y1 - y0);
      const a = y0 * stride + x0, b = y0 * stride + x1;
      const c = y1 * stride + x0, d = y1 * stride + x1;
      const mean = (table[d] - table[c] - table[b] + table[a]) / area;
      if (!deviation) return mean;
      const meanSquare = (squared[d] - squared[c] - squared[b] + squared[a]) / area;
      return Math.sqrt(Math.max(0, meanSquare - mean * mean));
    };
  }

  function contrast(light, dark) {
    return (light - dark) / (30 + (light + dark) * 0.5);
  }

  // Look for two darker eye sockets flanking a brighter bridge, lighter
  // cheeks below them, and a darker horizontal mouth. This simple pattern
  // has no trained weights or skin-color thresholds.
  function candidateScore(mean, x, y, d) {
    const lx = x - 0.5 * d;
    const rx = x + 0.5 * d;
    const left = mean(lx, y, 0.19 * d, 0.09 * d);
    const right = mean(rx, y, 0.19 * d, 0.09 * d);
    const bridge = mean(x, y + 0.10 * d, 0.13 * d, 0.16 * d);
    const lCheek = mean(lx, y + 0.42 * d, 0.20 * d, 0.14 * d);
    const rCheek = mean(rx, y + 0.42 * d, 0.20 * d, 0.14 * d);
    const lEye = contrast(0.55 * lCheek + 0.45 * bridge, left);
    const rEye = contrast(0.55 * rCheek + 0.45 * bridge, right);
    const weakerEye = Math.min(lEye, rEye);
    if (weakerEye < 0.055) return 0;
    const brow = mean(x, y - 0.39 * d, 0.42 * d, 0.15 * d);
    const forehead = contrast(brow, 0.5 * (left + right));
    if (forehead < 0.025) return 0;
    const cheeks = 0.5 * (lCheek + rCheek);
    const band = (h, w) => mean(x, y + h * d, w * d, 0.045 * d);
    const nose = Math.min(band(0.62, 0.15), band(0.73, 0.15), band(0.84, 0.15));
    const mouth = Math.min(band(1.02, 0.22), band(1.15, 0.22), band(1.28, 0.22));
    const chin = mean(x, y + 1.42 * d, 0.24 * d, 0.07 * d);
    const lips = contrast(0.35 * chin + 0.65 * cheeks, mouth);
    const nostrils = contrast(0.40 * bridge + 0.60 * cheeks, nose);
    if (lips < 0.012 || nostrils < 0.02) return 0;
    const shading = Math.abs(contrast(lCheek, rCheek)) + Math.abs(contrast(brow, cheeks));
    const cheekTexture = (mean(lx, y + 0.44 * d, 0.20 * d, 0.15 * d, true) +
      mean(rx, y + 0.44 * d, 0.20 * d, 0.15 * d, true)) / (60 + lCheek + rCheek);
    const score = 0.36 * Math.min(weakerEye, 0.70) +
      0.10 * Math.min((lEye + rEye) * 0.5, 0.70) +
      0.12 * Math.min(forehead, 0.60) + 0.20 * Math.min(lips, 0.60) +
      0.22 * Math.min(nostrils, 0.55);
    return score / (1 + shading * 1.5 + cheekTexture * 6);
  }

  function refine(mean, point, span, isMouth) {
    let bestPoint = point;
    let bestScore = -Infinity;
    for (let iy = -2; iy <= (isMouth ? 5 : 2); iy++) {
      for (let ix = -2; ix <= 2; ix++) {
        const x = point.x + ix * span * 0.06;
        const y = point.y + iy * span * 0.06;
        const core = mean(x, y, (isMouth ? 0.20 : 0.11) * span, 0.045 * span);
        const surround = mean(x, y, 0.25 * span, 0.17 * span);
        const score = contrast(surround, core) - (isMouth ? 0.013 : 0.025) * (Math.abs(ix) + Math.abs(iy));
        if (score > bestScore) {
          bestScore = score;
          bestPoint = { x, y };
        }
      }
    }
    return bestPoint;
  }

  function approximateFit(canvas) {
    const { width, height } = canvas;
    const size = Math.min(width, height);
    const fallback = {
      anchors: template(width * 0.5, height * 0.41, size * 0.27),
      estimated: false, detected: false,
    };
    if (size < 24) return fallback;
    const scale = Math.min(1, 200 / Math.max(width, height));
    const sample = document.createElement('canvas');
    sample.width = Math.max(1, Math.round(width * scale));
    sample.height = Math.max(1, Math.round(height * scale));
    const ctx = sample.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, sample.width, sample.height);
    ctx.drawImage(canvas, 0, 0, sample.width, sample.height);
    const mean = brightnessReader(ctx.getImageData(0, 0, sample.width, sample.height));
    const shortEdge = Math.min(sample.width, sample.height);
    let best = null;
    let bestScore = 0.16;
    for (let d = Math.max(8, shortEdge * 0.085); d <= shortEdge * 0.66; d *= 1.17) {
      const step = Math.max(2, d * 0.11);
      for (let y = d * 0.54; y <= sample.height - d * 1.43; y += step) {
        for (let x = d * 0.74; x <= sample.width - d * 0.74; x += step) {
          const score = candidateScore(mean, x, y, d);
          // For portrait snapshots, prefer larger, near-center arrangements
          // to tiny matching shapes in a busy background.
          const horizontalOffset = Math.abs(x / sample.width - 0.5);
          const verticalOffset = Math.abs(y / sample.height - 0.40);
          const framing = 1.05 - 0.48 * horizontalOffset - 0.4 * verticalOffset;
          const scalePreference = 1 / (1 + 1.8 * Math.abs(d / shortEdge - 0.22));
          const weight = scalePreference * framing;
          if (score * weight > bestScore) {
            bestScore = score * weight;
            best = { x, y, d };
          }
        }
      }
    }
    if (!best) return fallback;
    const anchors = template(best.x, best.y, best.d);
    anchors.leftEye = refine(mean, anchors.leftEye, best.d, false);
    anchors.rightEye = refine(mean, anchors.rightEye, best.d, false);
    anchors.mouth = refine(mean, anchors.mouth, best.d, true);
    for (const anchor of Object.values(anchors)) {
      anchor.x *= width / sample.width;
      anchor.y *= height / sample.height;
    }
    return { anchors, estimated: true, detected: false };
  }

  let detectorLoading;

  // All patches use 96 pixels per eye separation, in a frame parallel to the
  // eye line. This makes the measurements independent of image size and roll.
  const patchWidth = 161, patchHeight = 65, pixelsPerSpan = 96;
  const profiles = {
    leftEye:  { radius: 42, y: 0, band: 9, reference: 11, width: 0.44 },
    rightEye: { radius: 42, y: 0, band: 9, reference: 11, width: 0.44 },
    nose:     { radius: 43, y: 4, band: 10, reference: 10, width: 0.34 },
    mouth:    { radius: 71, y: 0, band: 15, reference: 13, width: 0.64 },
  };

  function featureWidth(data, config, isMouth) {
    const { radius, y: offset, band, reference } = config;
    const columns = [];
    const rowBytes = patchWidth * 4;
    const luma = i => data[i] * 0.30 + data[i + 1] * 0.59 + data[i + 2] * 0.11;
    const redness = i => data[i] - (data[i + 1] + data[i + 2]) / 2;
    for (let x = -radius; x <= radius; x++) {
      let strongest = 0;
      for (let y = -band; y <= band; y++) {
        const i = (Math.floor(patchHeight / 2) + offset + y) * rowBytes + (Math.floor(patchWidth / 2) + x) * 4;
        const a = i - reference * rowBytes, b = i + reference * rowBytes;
        if (data[i + 3] < 200 || data[a + 3] < 200 || data[b + 3] < 200) continue;
        const skin = (luma(a) + luma(b)) / 2;
        const valley = skin - luma(i);
        const lip = isMouth ? Math.max(0, redness(i) - (redness(a) + redness(b)) / 2) : 0;
        const ridge = (Math.max(valley, -valley * 0.35) + 0.6 * lip) / (32 + skin);
        strongest = Math.max(strongest, ridge * (1 - 0.22 * Math.abs(y) / band));
      }
      columns.push(strongest);
    }
    // Subtract local background texture on each side. Measuring quantiles
    // of the remaining contrast is less sensitive to a lone hair or freckle
    // than using the first and last dark pixel.
    const guard = Math.max(5, Math.round(radius * 0.22));
    const average = values => values.reduce((n, v) => n + v, 0) / values.length;
    const a = average(columns.slice(0, guard)), b = average(columns.slice(-guard));
    const last = columns.length - 1;
    const residual = columns.map((v, i) => v - (a * (last - i) + b * i) / last);
    const peak = Math.max(...residual);
    if (peak < 0.09) return null;
    const weights = residual.map(v => Math.max(0, v - Math.max(0.035, peak * 0.16)));
    const total = weights.reduce((n, v) => n + v, 0);
    const leftMass = weights.slice(0, radius).reduce((n, v) => n + v, 0);
    if (total <= 0 || leftMass < total * 0.13 || leftMass > total * 0.87) return null;
    let sum = 0, lo = -1, hi = -1;
    for (let i = 0; i <= last; i++) {
      sum += weights[i];
      if (lo < 0 && sum >= total * 0.07) lo = i;
      if (sum >= total * 0.93) { hi = i; break; }
    }
    const ratio = (hi - lo) / (pixelsPerSpan * config.width);
    if (lo < guard / 2 || hi > last - guard / 2 || ratio < 0.46 || ratio > 1.75) return null;
    return { ratio, quality: Math.min(1, (peak - 0.09) / 0.16) };
  }

  function measureSizes(source, anchors) {
    if (!source || !anchors || !Object.keys(profiles).every(name =>
      Number.isFinite(anchors[name]?.x) && Number.isFinite(anchors[name]?.y))) return {};
    const { leftEye, rightEye, nose } = anchors;
    const dx = rightEye.x - leftEye.x, dy = rightEye.y - leftEye.y;
    const span = Math.hypot(dx, dy);
    if (span < 19) return {};
    const cos = dx / span, sin = dy / span, scale = pixelsPerSpan / span;
    const centerX = (leftEye.x + rightEye.x) / 2, centerY = (leftEye.y + rightEye.y) / 2;
    const sideways = Math.abs(((nose.x - centerX) * cos + (nose.y - centerY) * sin) / span);
    // Apparent width also changes as the head turns. Soften these independent
    // size corrections on turned faces, where the renderer projects each side.
    const trust = Math.min(1, (span - 18) / 22) *
      Math.max(0.25, 1 - 1.8 * Math.max(0, sideways - 0.06));
    const patch = document.createElement('canvas');
    patch.width = patchWidth;
    patch.height = patchHeight;
    const ctx = patch.getContext('2d', { willReadFrequently: true });
    const sizes = {};
    try {
      for (const [name, config] of Object.entries(profiles)) {
        const p = anchors[name];
        ctx.resetTransform();
        ctx.clearRect(0, 0, patchWidth, patchHeight);
        ctx.setTransform(scale * cos, -scale * sin, scale * sin, scale * cos,
          Math.floor(patchWidth / 2) - scale * (cos * p.x + sin * p.y),
          Math.floor(patchHeight / 2) - scale * (-sin * p.x + cos * p.y));
        ctx.drawImage(source, 0, 0);
        const width = featureWidth(ctx.getImageData(0, 0, patchWidth, patchHeight).data, config, name === 'mouth');
        if (width) {
          const delta = width.ratio - 1;
          const shift = 0.75 * delta / (1 + Math.abs(delta));
          sizes[name] = Math.round(1000 * (1 + shift * width.quality * trust)) / 1000;
        }
      }
    } catch { return {}; }
    return sizes;
  }

  function loadDetector() {
    if (window.ClownLandmarks) return Promise.resolve(window.ClownLandmarks);
    if (!detectorLoading) {
      detectorLoading = new Promise(resolve => {
        const script = document.createElement('script');
        const finish = () => {
          clearTimeout(timer);
          script.onload = script.onerror = null;
          script.remove();
          resolve(window.ClownLandmarks || null);
        };
        // A slow or unavailable asset should still leave a usable placement guide.
        const timer = setTimeout(finish, 10000);
        script.onload = script.onerror = finish;
        script.src = document.querySelector('meta[name="landmark-detector"]').content;
        document.head.append(script);
      }).finally(() => { detectorLoading = null; });
    }
    return detectorLoading;
  }

  // Work in a bounded luminance thumbnail. Exposure-relative thresholds keep
  // this fallback independent of palette, skin color and input resolution.
  function animationPixels(source, maxDimension = 216) {
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, maxDimension / Math.max(source.width, source.height));
    canvas.width = Math.max(1, Math.round(source.width * scale));
    canvas.height = Math.max(1, Math.round(source.height * scale));
    const ctx = canvas.getContext('2d', {willReadFrequently:true});
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const gray = new Uint8Array(canvas.width * canvas.height);
    const histogram = new Uint32Array(256);
    for (let i=0; i<gray.length; i++) {
      const j=i*4;
      gray[i] = Math.round(.299*image.data[j] + .587*image.data[j+1] + .114*image.data[j+2]);
      histogram[gray[i]]++;
    }
    function percentile(frac) {
      let count=0;
      for (let i=0; i<255; i++) if ((count+=histogram[i]) >= gray.length*frac) return i;
      return 255;
    }
    return {gray, width:canvas.width, height:canvas.height, scale, image, source, low:percentile(.05), high:percentile(.95)};
  }

  // A sufficiently enlarged illustrated eye may fill the model's entire face
  // window. Look for a compact catchlight enclosed by a dark pupil, with
  // visible sclera on BOTH sides. Two pupils must agree in size, roll and
  // relative lighting direction before they can become an eye-only face.
  function closeupEyes(frame) {
    const {gray, width:w, height:h, scale, low, high} = frame;
    if (high-low < 65) return [];
    const dark = low+.27*(high-low), light = low+.59*(high-low);
    const seen = new Uint8Array(gray.length), queue = new Int32Array(gray.length), pupils = [];
    for (let seed=0; seed<gray.length; seed++) {
      if (seen[seed] || gray[seed]<light) continue;
      queue[0]=seed; seen[seed]=1;
      let count=1, left=w, right=0, top=h, bottom=0;
      for (let q=0; q<count; q++) {
        const i=queue[q], x=i%w, y=Math.floor(i/w);
        left=Math.min(left,x); right=Math.max(right,x); top=Math.min(top,y); bottom=Math.max(bottom,y);
        if (x>0) visit(i-1);
        if (x<w-1) visit(i+1);
        if (y>0) visit(i-w);
        if (y<h-1) visit(i+w);
      }
      function visit(i) {
        if (!seen[i] && gray[i]>=light) { seen[i]=1; queue[count++]=i; }
      }
      const gw=right-left+1, gh=bottom-top+1;
      if (count<2 || count>w*h*.007 || gw/gh<.4 || gw/gh>2 || count<.58*gw*gh) continue;
      const gx=(left+right)>>1, gy=(top+bottom)>>1, pad=Math.max(1,Math.round(Math.max(gw,gh)*.25));
      if (left<pad || right+pad>=w || top<pad || bottom+pad>=h) continue;
      if (Math.max(gray[gy*w+left-pad],gray[gy*w+right+pad],gray[(top-pad)*w+gx],gray[(bottom+pad)*w+gx])>=dark) continue;
      const rows=[];
      for (let y=Math.max(0,gy-2*gh); y<=Math.min(h-1,gy+5*gh); y++) {
        const row=y*w;
        if (gray[row+gx]>=dark) continue;
        let a=gx, b=gx;
        while (a>0 && gray[row+a-1]<dark) a--;
        while (b+1<w && gray[row+b+1]<dark) b++;
        const width=b-a+1;
        if (width<=Math.max(6,w*.032,gw*3) || width>=Math.min(w*.62,gw*21)) continue;
        const padding=Math.max(2,Math.round(width*.23));
        let lumaLeft=0, lumaRight=0;
        for (let j=1; j<=padding; j++) {
          if (a-j>=0) lumaLeft=Math.max(lumaLeft,gray[row+a-j]);
          if (b+j<w) lumaRight=Math.max(lumaRight,gray[row+b+j]);
        }
        if (Math.min(lumaLeft,lumaRight)>=light) rows.push({x:(a+b)/2,y,width});
      }
      if (rows.length<2) continue;
      const diameter=Math.max(...rows.map(row=>row.width));
      const core=rows.filter(row=>row.width>=.86*diameter);
      const x=core.reduce((sum,row)=>sum+row.x,0)/core.length;
      const y=core.reduce((sum,row)=>sum+row.y,0)/core.length;
      pupils.push({x,y,diameter,height:Math.max(gh*2,rows.at(-1).y-rows[0].y+1),glintX:(gx-x)/diameter,glintY:(gy-y)/diameter});
    }
    const pairs=[];
    for (let i=0; i<pupils.length; i++) for (let j=i+1; j<pupils.length; j++) {
      const [a,b]=pupils[i].x<pupils[j].x ? [pupils[i],pupils[j]] : [pupils[j],pupils[i]];
      const dx=b.x-a.x, dy=b.y-a.y, span=Math.hypot(dx,dy);
      if (span<.18*Math.min(w,h) || Math.abs(dy)>.67*dx) continue;
      if (Math.min(a.diameter,b.diameter)<.27*span || Math.max(a.diameter,b.diameter)>.8*span) continue;
      const similarity=Math.min(a.diameter,b.diameter)/Math.max(a.diameter,b.diameter);
      if (similarity<.60 || Math.hypot(a.glintX-b.glintX,a.glintY-b.glintY)>.35) continue;
      const x=(a.x+b.x)/2, y=(a.y+b.y)/2;
      pairs.push({inferred:true, detected:true, noseOpacity:0, mouthOpacity:0, score:span*similarity,
        inkEyes:[a,b].map(p=>({rx:p.diameter*.5/span,ry:Math.min(p.diameter,p.height)*.5/span})),
        anchors:{leftEye:{x:a.x/scale,y:a.y/scale},rightEye:{x:b.x/scale,y:b.y/scale},
          nose:{x:(x-.62*dy)/scale,y:(y+.62*dx)/scale},mouth:{x:(x-dy)/scale,y:(y+dx)/scale}}});
    }
    return pairs.sort((a,b)=>b.score-a.score);
  }

  function supportsSparseFace(face, frame, mean, candidates) {
    const {leftEye, rightEye}=face.anchors;
    const dx=rightEye.x-leftEye.x, dy=rightEye.y-leftEye.y, span=Math.hypot(dx,dy);
    if (span*frame.scale < 5 || !Number.isFinite(span)) return false;
    // Text can get a high softmax score on a crop. Small proposals need
    // independent scale agreement; both predicted eyes also need local ink
    // against the surrounding cheeks/brow, along the tilted face axes.
    if (span*frame.scale<.054*Math.min(frame.width,frame.height) &&
        !candidates.some(other=>other!==face && window.ClownMesh.sameFace(face,other))) return false;
    const read=(p,u,v,rx,ry)=>mean((p.x+u*dx-v*dy)*frame.scale,
      (p.y+u*dy+v*dx)*frame.scale,rx*span*frame.scale,ry*span*frame.scale);
    const evidence=[leftEye,rightEye].map(eye=>{
      const pupil=Math.min(...[-.12,0,.12].map(u=>read(eye,u,0,.13,.07)));
      const skin=Math.max(read(eye,0,.40,.18,.11),read(eye,0,-.29,.18,.08));
      return skin-pupil;
    });
    return Math.min(...evidence)>9 && evidence[0]+evidence[1]>48;
  }

  function hasTwoEyelids({leftEye,rightEye}, scale, mean) {
    const dx=(rightEye.x-leftEye.x)*scale, dy=(rightEye.y-leftEye.y)*scale, d=Math.hypot(dx,dy);
    return [leftEye,rightEye].every(eye=>[-.12,0,.12].some(along=>{
      const x=eye.x*scale+along*dx, y=eye.y*scale+along*dy;
      const mid=mean(x,y,.085*d,.06*d);
      const top=mean(x+.23*dy,y-.23*dx,.10*d,.08*d);
      const bottom=mean(x-.25*dy,y+.25*dx,.10*d,.08*d);
      return Math.min(top,bottom)-mid>5;
    }));
  }

  // Dark video can still show facial detail. This veto requires a broad,
  // nearly uniform black patch at an eye and either a bright background
  // opening at the nose or several equally flat, black feature locations.
  // Apply it to animation observations only, before the tracker propagates
  // the accidental fit through neighboring frames.
  function isSilhouette(face, {gray,width,height,scale}) {
    if (face.inkEyes || face.inkLips || face.profile) return false;
    const a=face.anchors;
    const span=Math.hypot(a.rightEye.x-a.leftEye.x,a.rightEye.y-a.leftEye.y)*scale;
    const rx=Math.max(1,Math.round(span*.14)), ry=Math.max(1,Math.round(span*.11));
    function core(p) {
      const cx=Math.round(p.x*scale),cy=Math.round(p.y*scale);
      if (cx-rx<0 || cx+rx>=width || cy-ry<0 || cy+ry>=height) return null;
      let dark=0, sum=0, count=0;
      for (let y=cy-ry;y<=cy+ry;y++) for (let x=cx-rx;x<=cx+rx;x++) {
        const value=gray[y*width+x];
        count++; sum+=value;
        if (value<=20) dark++;
      }
      const luma=sum/count;
      return {black:dark/count>=.66 && luma<24,luma};
    }
    const left=core(a.leftEye),right=core(a.rightEye),nose=core(a.nose),mouth=core(a.mouth);
    if (!(left?.black || right?.black) || !nose) return false;
    // A bright nose above a dark, readable mouth can be a real drawn face.
    return nose.luma>=110 && mouth?.luma>=65 &&
      nose.luma>6.2*Math.min(left?.luma ?? Infinity,right?.luma ?? Infinity) ||
      nose.black && mouth?.black && [left,right,nose,mouth].every(part=>part?.luma<=15);
  }

  function overlapsForehead(a, b) {
    const center=p=>({x:(p.leftEye.x+p.rightEye.x)/2,y:(p.leftEye.y+p.rightEye.y)/2});
    const eye=center(a);
    const c=center(b), x=b.rightEye.x-b.leftEye.x, y=b.rightEye.y-b.leftEye.y, d2=x*x+y*y;
    const scale=Math.hypot(a.rightEye.x-a.leftEye.x,a.rightEye.y-a.leftEye.y)/Math.sqrt(d2);
    if (d2<64 || scale<.7 || scale>1.5) return false;
    const along=p=>((p.x-c.x)*x+(p.y-c.y)*y)/d2;
    const down=p=>((p.y-c.y)*x-(p.x-c.x)*y)/d2;
    // The proposed lower features must occupy the existing wearer's
    // forehead and eye area. Neighboring faces land outside this strip.
    return Math.abs(along(eye))<.75 && [a.nose,a.mouth].every(p=>Math.abs(along(p))<.51) &&
      down(eye)<-2/3 && down(eye)>-1.65 && down(a.mouth)>-.28 && down(a.mouth)<.49;
  }

  function layeredAboveMesh(sparse, measured, previous) {
    if (!sparse.inferred || sparse.mesh || sparse.profile || sparse.inkEyes || sparse.inkLips) return false;
    return measured.some(face=>face.mesh && !face.profile && overlapsForehead(sparse.anchors,face.anchors) &&
      previous.some(p=>Math.hypot(face.anchors.nose.x-p.anchors.nose.x,face.anchors.nose.y-p.anchors.nose.y)<
        .40*Math.hypot(face.anchors.rightEye.x-face.anchors.leftEye.x,face.anchors.rightEye.y-face.anchors.leftEye.y)));
  }

  // Sparse detectors can also mistake a lens, cheek or painted mark on a
  // confirmed face for a second, smaller face. Use the actual mesh outline;
  // neighboring people may still have overlapping detection rectangles.
  const headContour=[10,284,389,454,397,378,152,149,172,234,162,54];
  function nestedInMesh(face, dense) {
    const span=({anchors:a})=>Math.hypot(a.leftEye.x-a.rightEye.x,a.leftEye.y-a.rightEye.y);
    const {leftEye,rightEye,nose}=face.anchors;
    const midpoint={x:(leftEye.x+rightEye.x)/2,y:(leftEye.y+rightEye.y)/2};
    return dense.some(parent=>{
      if (face.profile && parent.profile && parent.mesh && !face.mesh) {
        // A profile-only sparse proposal may read the mouth crease as an
        // eyelid. The measured lip and the proposed eye cannot both occupy it.
        const eye=face.leftEyeOpacity ? leftEye : rightEye, lip=parent.anchors.mouth;
        if (Math.hypot(eye.x-lip.x,eye.y-lip.y)<.36*parent.profileSpan) return true;
      }
      const relativeSize=span(face)/(parent.profileSpan || span(parent));
      if (relativeSize>1.15 || !parent.mesh) return false;
      const contour=headContour.map(index=>parent.mesh[index]);
      function inside(point) {
        let covered=false;
        for (let i=0,j=contour.length-1; i<contour.length; j=i++) {
          const a=contour[i], b=contour[j];
          if ((a.y>point.y)!==(b.y>point.y) && point.x<(b.x-a.x)*(point.y-a.y)/(b.y-a.y)+a.x) covered=!covered;
        }
        return covered;
      }
      return relativeSize<.78 ? inside(midpoint) || inside(nose) : inside(midpoint) && inside(nose);
    });
  }

  // The face mesh includes the hidden side of a head. Use both depth separation
  // and foreshortening so a small head roll cannot hide a visible eye.
  function profileFromMesh(face, width, height, corroborated = false) {
    const m = face?.mesh;
    if (!m || face.inferred || face.profile) return face;
    const eyes = [[33,133],[263,362]].map(([a,b]) => ({
      x:(m[a].x+m[b].x)/2, y:(m[a].y+m[b].y)/2, z:(m[a].z+m[b].z)/2,
      width:Math.hypot(m[a].x-m[b].x, m[a].y-m[b].y)
    }));
    const [near,far] = eyes.sort((a,b)=>a.z-b.z);
    const separation = Math.hypot(near.x-far.x,near.y-far.y);
    const depth = far.z-near.z, span = Math.hypot(separation,depth);
    // At a nearly edge-on pose both projected eyelids may be equally narrow.
    // The z separation and overlapping eye centers establish the hidden side.
    const {leftEye,rightEye,nose,mouth} = face.anchors;
    // On small profile crops the model can give similarly wide lids even
    // when the nose projects far beyond both eyes. Require depth as well
    // as lateral displacement before hiding the farther eye.
    const sideOn=corroborated && depth>.70*span &&
      Math.abs(nose.x-(leftEye.x+rightEye.x)/2)>.72*separation;
    if (!(span > 3) || (!sideOn && (depth < span*.73 || (far.width > near.width*.61 && depth < span*.92)))) return face;
    const abs = (p,q) => Math.hypot(p.x-q.x,p.y-q.y);
    const left = abs(near,leftEye) < abs(near,rightEye);
    const inFrame = p => p.x >= 0 && p.x < width && p.y >= 0 && p.y < height;
    return {...face, profile:true, profileSpan:span, leftEyeOpacity:Number(left), rightEyeOpacity:Number(!left),
      noseOpacity:Number(inFrame(nose)), mouthOpacity:Number(inFrame(mouth))};
  }

  function profileFacesFromMesh(faces, width, height) {
    const result = faces.map(face=>profileFromMesh(face,width,height));
    const profiles = result.filter(face=>face.profile && face.mesh);
    if (!profiles.length) return result;
    return result.filter(face=>!profiles.some(parent=>{
      if (face === parent) return false;
      const {leftEye,rightEye,nose} = face.anchors;
      const scale = parent.profileSpan;
      if (Math.hypot(rightEye.x-leftEye.x,rightEye.y-leftEye.y) > scale*.62) return false;
      // Tight group-scan tiles sometimes recognize the visible ear as a second
      // face. Reject it only if its eyes AND nose lie in that same ear region.
      const ear = parent.mesh[234].z < parent.mesh[454].z ? parent.mesh[234] : parent.mesh[454];
      return [leftEye,rightEye,nose].every(p=>Math.hypot(p.x-ear.x,p.y-ear.y) < .64*scale);
    }));
  }

  // BlazeFace can place both pupils across one visible eyelid on a full side
  // view. Check the signed nose and mouth displacement, then localize the lid
  // itself from surrounding skin brightness in the tilted coordinate system.
  function sparseObservation(face, frame, mean, proposals, stillRetry = false) {
    const {leftEye, rightEye, nose, mouth} = face.anchors;
    const dx=rightEye.x-leftEye.x, dy=rightEye.y-leftEye.y;
    const length=Math.hypot(dx,dy), size=length*frame.scale;
    if (size<5) return null;
    const center={x:(leftEye.x+rightEye.x)/2,y:(leftEye.y+rightEye.y)/2};
    const along=p=>((p.x-center.x)*dx+(p.y-center.y)*dy)/(length*length);
    const below=p=>((p.y-center.y)*dx-(p.x-center.x)*dy)/(length*length);
    const position=(u,v)=>({x:center.x+u*dx-v*dy,y:center.y+u*dy+v*dx});
    const read=(u,v,rx,ry)=>{
      const p=position(u,v);
      return mean(p.x*frame.scale,p.y*frame.scale,size*rx,size*ry);
    };
    const yaw=along(nose), turn=Math.sign(yaw);
    // Retry a borderline yaw only on a large, high-confidence still proposal
    // when the first pass found no face. Its eyelid still needs pixel support.
    const reliableTurn=stillRetry && face.confidence>.93 && size>.16*Math.min(frame.width,frame.height) &&
      Math.abs(yaw)>.37 && turn*along(mouth)>.32;
    const sideways=(Math.abs(yaw)>.45 || reliableTurn) && turn*along(mouth)>.28 && below(mouth)>.68;
    const wide=size>.15*Math.min(frame.width,frame.height);
    if (sideways || wide) {
      const columns=[];
      for (let i=-10; i<=10; i++) {
        const u=i*.075;
        let high=0, best=0;
        for (let j=-5; j<=5; j++) {
          const v=j*.07, iris=read(u,v,.055,.045);
          const skin=Math.min(read(u,v-.21,.085,.045),read(u,v+.24,.085,.055));
          const signal=(skin-iris)/(35+skin)-.10*Math.abs(v);
          if (signal>high) { high=signal; best=v; }
        }
        columns.push({u,v:best,signal:high});
      }
      const peak=Math.max(...columns.map(c=>c.signal));
      // A close-up of plain skin or an ear has shading and ridges, but no
      // dark eyelid bounded above and below by brighter skin.
      if (peak<.115) return null;
      // Two separated bands of lid contrast indicate a turned face with both
      // eyes still visible. Keep ordinary paint and check them independently.
      const peakIn=(a,b)=>Math.max(...columns.slice(a,b).map(c=>c.signal));
      const valley=Math.min(...columns.slice(8,13).map(c=>c.signal));
      const separateLids=Math.min(peakIn(1,7),peakIn(14,20)) > peak*.49 && valley<peak*.36;
      if (sideways && (Math.abs(yaw)>.8 || !separateLids)) {
        if (face.confidence<.84 || size<.068*Math.min(frame.width,frame.height)) return null;
        const weights=columns.map(c=>Math.max(0,c.signal-peak*.46));
        const sum=weights.reduce((a,b)=>a+b,0);
        const u=columns.reduce((a,c,i)=>a+c.u*weights[i],0)/sum;
        const v=columns.reduce((a,c,i)=>a+c.v*weights[i],0)/sum;
        // The wing of the eyelid extends toward the temple. Move from the
        // contrast centroid toward the nose to place the stamp over the eye.
        const eye=position(u+turn*.095,v+.095);
        const span=length*Math.max(1.22,Math.min(2.8,below(mouth)*.93));
        const spread=columns.reduce((a,c,i)=>a+weights[i]*(c.u-u)**2,0);
        const tilt=spread>0 ? Math.max(-.55,Math.min(.55,
          columns.reduce((a,c,i)=>a+weights[i]*(c.u-u)*(c.v-v),0)/spread)) : 0;
        const eyeWidth=Math.hypot(dx-tilt*dy,dy+tilt*dx);
        const far={x:eye.x+turn*span*(dx-tilt*dy)/eyeWidth,y:eye.y+turn*span*(dy+tilt*dx)/eyeWidth};
        const left=turn>0;
        const anchors={leftEye:left?eye:far,rightEye:left?far:eye,nose,mouth};
        const observation={anchors,profile:true,profileSpan:span,leftEyeOpacity:Number(left),rightEyeOpacity:Number(!left),
          noseOpacity:0,mouthOpacity:0,inferred:true,detected:true,confidence:face.confidence};
        // A smooth cheek next to the eye is usable even when the nose or lips
        // have been cropped away. Compare local color and texture to that
        // person's own under-eye skin, without assuming a particular tone.
        const cheek=position(u-turn*.15*span/length,v+.72*span/length);
        const sample=(p,r)=>{
          const x=Math.round(p.x*frame.scale), y=Math.round(p.y*frame.scale);
          if (x-r<0 || x+r>=frame.width || y-r<0 || y+r>=frame.height) return null;
          const rgb=[0,0,0], data=frame.image.data;
          for (let j=-1;j<=1;j++) for (let i=-1;i<=1;i++) {
            const k=4*((y+j*r)*frame.width+x+i*r);
            if (data[k+3]<240) return null;
            for(let c=0;c<3;c++) rgb[c]+=data[k+c]/9;
          }
          return rgb;
        };
        const r=Math.max(1,Math.round(span*frame.scale*.12));
        const ref=sample(position(u,v+.42*span/length),r), patch=sample(cheek,r);
        if (ref && patch && Math.max(...ref.map((c,i)=>Math.abs(c-patch[i])))<26 &&
            mean(cheek.x*frame.scale,cheek.y*frame.scale,r*1.6,r*1.6,true)<15) observation.profileCheek=cheek;
        return observation;
      }
    }
    if (!supportsSparseFace(face,frame,mean,proposals)) return null;
    return {anchors:face.anchors,confidence:face.confidence,inferred:true,detected:true};
  }

  function sparseFaces(proposals, frame, stillRetry = false) {
    const mean=brightnessReader(frame.image);
    const hits=proposals.map(face=>sparseObservation(face,frame,mean,proposals,stillRetry)).filter(Boolean);
    // Keep a secondary crop from painting a frontal face halfway down the
    // same profile (often an ear, hair curl or glasses).
    const profiles=hits.filter(face=>face.profile);
    const near=face=>face.anchors[face.leftEyeOpacity?'leftEye':'rightEye'];
    return [...profiles,...hits.filter(face=>!face.profile)].filter((face,i)=>!profiles.some((other,j)=>{
      if (face===other || (face.profile && j>=i)) return false;
      const eye=near(other), point=face.profile?near(face):face.anchors.nose;
      if (face.profile) return Math.hypot(point.x-eye.x,point.y-eye.y)<.65*Math.max(face.profileSpan,other.profileSpan);
      const turn=other.leftEyeOpacity?1:-1, u=(point.x-eye.x)*turn/other.profileSpan, v=(point.y-eye.y)/other.profileSpan;
      return u>=-2.2 && u<=1.0 && v>=-.95 && v<=2;
    }));
  }

  // The face detector responds differently to the two yaw directions. Give
  // it one reflected view when the ordinary models and drawing fit are empty.
  // Accept only a measured 3D profile with visible features on the original.
  async function reflectedProfiles(source, signal) {
    const width=source.width,height=source.height,scale=Math.min(1,384/Math.max(width,height));
    const mirror=document.createElement('canvas');
    mirror.width=Math.max(1,Math.round(width*scale)); mirror.height=Math.max(1,Math.round(height*scale));
    const ctx=mirror.getContext('2d');
    ctx.translate(mirror.width,0); ctx.scale(-1,1);
    ctx.drawImage(source,0,0,mirror.width,mirror.height);
    try {
      const measured=await window.ClownMesh.detect(mirror,'FRAME',undefined,signal);
      const faces=measured.map(face=>window.ClownMesh.unreflectFace(face,width,height,mirror.width,mirror.height));
      return profileFacesFromMesh(faces,width,height).filter(face=>{
        const eye=face.anchors[face.leftEyeOpacity ? 'leftEye' : 'rightEye'];
        return face.profile && face.noseOpacity && face.mouthOpacity && eye.x>=0 && eye.x<width &&
          eye.y>=0 && eye.y<height && face.profileSpan>=Math.max(10,.05*Math.min(width,height));
      });
    } catch {
      signal?.throwIfAborted();
      return [];
    }
  }

  const yuNetTrial = window.location && new URLSearchParams(window.location.search).get('yunet') === '1';
  let yuNetLoading, yuNetRetryAfter = 0;

  function loadYuNet() {
    if (window.ClownYuNet) return Promise.resolve(window.ClownYuNet);
    if (!yuNetLoading) {
      yuNetLoading = new Promise(resolve => {
        const script = document.createElement('script');
        function finish() {
          clearTimeout(timer);
          script.remove();
          script.onload = script.onerror = null;
          resolve(window.ClownYuNet || null);
        }
        const timer = setTimeout(finish, 5000);
        script.onload = script.onerror = finish;
        script.src = window.ClownAssets.url('assets/yunet/detect.js');
        document.head.append(script);
      }).finally(() => { yuNetLoading = null; });
    }
    return yuNetLoading;
  }

  // YuNet predicts both eyes and both corners of the mouth, including ones
  // hidden behind the nose. A strong lateral nose displacement identifies
  // the farther eye to hide. Even a confident box can have a poor mouth fit.
  function yuNetGuide(hit) {
    if (!hit) return null;
    const {box,eyes,nose,mouthCorners} = hit;
    if (!(hit.confidence >= .90) || !box || !eyes || !nose || !mouthCorners ||
        eyes.length !== 2 || mouthCorners.length !== 2) return null;
    if (![box.x,box.y,box.width,box.height,...[...eyes,nose,...mouthCorners].flatMap(p => [p?.x,p?.y])].every(Number.isFinite) ||
        Math.min(box.width,box.height) < 16) return null;
    const mid = {x:(eyes[0].x+eyes[1].x)/2,y:(eyes[0].y+eyes[1].y)/2};
    const mouth = {x:(mouthCorners[0].x+mouthCorners[1].x)/2,y:(mouthCorners[0].y+mouthCorners[1].y)/2};
    let [leftEye,rightEye] = eyes;
    if ((rightEye.x-leftEye.x)*(mouth.y-mid.y) < (rightEye.y-leftEye.y)*(mouth.x-mid.x)) {
      [leftEye,rightEye] = [rightEye,leftEye];
    }
    const dx = rightEye.x-leftEye.x, dy = rightEye.y-leftEye.y, distance = Math.hypot(dx,dy);
    if (distance < 2 || distance > .78*box.height) return null;
    const down = p => ((p.y-mid.y)*dx-(p.x-mid.x)*dy)/distance;
    const mouthDepth = down(mouth), noseDepth = down(nose);
    if (mouthDepth < .10*box.height || mouthDepth > .80*box.height ||
        noseDepth < -.04*box.height || noseDepth > mouthDepth+.08*box.height) return null;
    const yaw = ((nose.x-mid.x)*dx+(nose.y-mid.y)*dy)/(distance*distance);
    return {anchors:{leftEye,rightEye,nose,mouth}, confidence:hit.confidence, yaw};
  }

  function yuNetSparse(guide, frame, mean, box) {
    const {anchors,confidence,yaw} = guide;
    const profile = Math.abs(yaw) > .45;
    if (!profile) return supportsSparseFace(guide,frame,mean,[guide]) ?
      {anchors,confidence,inferred:true,detected:true} : null;
    const key = yaw > 0 ? 'leftEye' : 'rightEye';
    const span = Math.max(Math.hypot(anchors.leftEye.x-anchors.rightEye.x,anchors.leftEye.y-anchors.rightEye.y),.34*box.height);
    const scale = frame.scale, p = anchors[key];
    const eye = refine(mean,{x:p.x*scale,y:p.y*scale},span*scale,false);
    if (eye.x<1 || eye.y<1 || eye.x>=frame.width-1 || eye.y>=frame.height-1) return null;
    const core = mean(eye.x,eye.y,.09*span*scale,.045*span*scale);
    const surround = mean(eye.x,eye.y,.23*span*scale,.16*span*scale);
    if (contrast(surround,core) < .06) return null;
    // A five-point profile does not outline the lips or even establish that
    // the nose tip is on skin. Paint only the independently supported eyelid.
    return {anchors:{...anchors,[key]:{x:eye.x/scale,y:eye.y/scale}},confidence,
      profile:true,inferred:true,detected:true,profileSpan:span,
      leftEyeOpacity:Number(key==='leftEye'),rightEyeOpacity:Number(key==='rightEye'),noseOpacity:0,mouthOpacity:0};
  }

  // Only question a sparse fit when the two eye marks nearly overlap and the
  // nose projects to one side. Separate eye sockets on a 478-point mesh and
  // measured ink outlines are better visibility evidence.
  function sparseTurn(anchors) {
    const {leftEye,rightEye,nose,mouth} = anchors;
    const dx=rightEye.x-leftEye.x, dy=rightEye.y-leftEye.y, span=Math.hypot(dx,dy);
    if (span < 2) return null;
    const midX=(leftEye.x+rightEye.x)/2, midY=(leftEye.y+rightEye.y)/2;
    const depth=((mouth.y-midY)*dx-(mouth.x-midX)*dy)/span;
    const yaw=((nose.x-midX)*dx+(nose.y-midY)*dy)/(span*span);
    if (depth <= 0 || span/depth >= .46 || Math.abs(yaw) < .55) return null;
    return {near:yaw>0?'leftEye':'rightEye', far:yaw>0?'rightEye':'leftEye', ratio:span/depth};
  }

  function confirmEyeVisibility(faces, turns, hits) {
    const guides=hits.map(hit=>({guide:yuNetGuide(hit),box:hit?.box})).filter(({guide})=>guide);
    return faces.map((face,i)=>{
      const turn=turns[i];
      if (!turn) return face;
      const a=face.anchors, distance=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y);
      const matches=[];
      for (const {guide,box} of guides) {
        const b=guide.anchors, other=sparseTurn(b);
        if (!other || distance(a.nose,b.nose)>.16*box.height || distance(a.mouth,b.mouth)>.14*box.height ||
            distance(a[turn.near],b[other.near])>.12*box.height) continue;
        const near=a[turn.near], far=a[turn.far], nearB=b[other.near], farB=b[other.far];
        const cos=((far.x-near.x)*(farB.x-nearB.x)+(far.y-near.y)*(farB.y-nearB.y)) /
          (distance(far,near)*distance(farB,nearB));
        if (cos<=.8) continue;
        // Do not borrow the turn of a second, overlapping face in a group.
        const ambiguous=faces.some((neighbor,j)=>j!==i &&
          distance(neighbor.anchors.nose,b.nose) <= distance(a.nose,b.nose)+.05*box.height &&
          distance(neighbor.anchors.mouth,b.mouth) <= distance(a.mouth,b.mouth)+.05*box.height);
        if (!ambiguous) matches.push(other);
      }
      if (matches.length!==1) return face;
      // A three-quarter face may still show both eyes. Taper only the far
      // paint with the less extreme of the two measurements. The four user
      // controls and this face's original nose/lip geometry stay authoritative.
      const ratio=Math.max(turn.ratio,matches[0].ratio);
      return {...face,[turn.far+'Opacity']:Math.min(1,Math.max(0,(ratio-.34)/.12))};
    });
  }

  async function yuNetFaces(source, frame, denseReady, signal, existing=[], getDetector=loadYuNet) {
    if (performance.now() < yuNetRetryAfter) return existing;
    const turns=existing.map(face=>face.inferred && !face.profile && !face.inkEyes && !face.inkLips &&
      face.confidence >= .85 && (face.leftEyeOpacity??1)===1 && (face.rightEyeOpacity??1)===1
      ? sparseTurn(face.anchors) : null);
    if (existing.length && !turns.some(Boolean)) return existing;
    signal?.throwIfAborted();
    const request = new AbortController();
    const stop = () => request.abort();
    signal?.addEventListener('abort',stop,{once:true});
    const deadline = setTimeout(stop,2500);
    const stopped = new Promise(resolve => request.signal.addEventListener('abort',() => resolve(existing),{once:true}));
    async function recover() {
      const detector = await getDetector();
      request.signal.throwIfAborted();
      if (!detector) throw Error('YuNet unavailable');
      const hits = await detector.detect(source,request.signal);
      request.signal.throwIfAborted();
      if (existing.length) return confirmEyeVisibility(existing,turns,hits);
      const found = [];
      let mean;
      for (const hit of hits.slice(0,8)) {
        const guide = yuNetGuide(hit);
        if (!guide) continue;
        let face;
        if (denseReady) {
          // Require agreement with the independent keypoints before using a
          // detailed mesh from this crop. A turned profile also gets a mirror.
          const turned = Math.abs(guide.yaw) > .45;
          const near = guide.yaw > 0 ? 'leftEye' : 'rightEye';
          const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
          for (const mirror of turned ? [false,true] : [false]) {
            let raw;
            try { raw = await window.ClownMesh.detectInBox(source,hit.box,request.signal,mirror); }
            catch { request.signal.throwIfAborted(); break; }
            request.signal.throwIfAborted();
            face = profileFacesFromMesh(raw,source.width,source.height).find(candidate => {
              const a = candidate.anchors, b = guide.anchors;
              if (turned && (!candidate.profile || distance(a[candidate.leftEyeOpacity ? 'leftEye' : 'rightEye'],
                  b[near]) > .15*hit.box.height)) return false;
              return distance(a.nose,b.nose) < .22*hit.box.height && distance(a.mouth,b.mouth) < .22*hit.box.height;
            });
            if (face) break;
          }
        }
        if (!face) {
          frame ||= animationPixels(source);
          mean ||= brightnessReader(frame.image);
          face = yuNetSparse(guide,frame,mean,hit.box);
        }
        if (face && !found.some(old => window.ClownMesh.sameFace(old,face))) found.push(face);
      }
      // A newly localized frontal drawing can supply its actual ink contours
      // once the drawing fitter has eye and mouth seeds in the right place.
      return found.some(face => face.inferred && !face.profile)
        ? window.ClownDrawing.fit(frame,found).slice(0,found.length) : found;
    }
    try {
      const result = await Promise.race([recover(),stopped]);
      signal?.throwIfAborted();
      if (request.signal.aborted) yuNetRetryAfter = performance.now()+30000;
      return result;
    } catch {
      signal?.throwIfAborted();
      yuNetRetryAfter = performance.now()+30000;
      return existing;
    } finally {
      clearTimeout(deadline);
      signal?.removeEventListener('abort',stop);
    }
  }

  function drawingFaces(canvas, sparseHints = [], maxDimension = 216) {
    return window.ClownDrawing.fit(animationPixels(canvas, maxDimension), sparseHints);
  }

  // Catchlights inferred from black-and-white hatching can look like a pair
  // of pupils. Dense alternating ink below their midpoint can belong to the
  // same hair texture, so leave a two-eye guess there unpainted.
  function checkLineArtFaces(frame, faces) {
    const unconfirmed = face => face.inferred && !face.mesh && !face.profile && !face.inkLips;
    if (!faces.some(unconfirmed)) return faces;
    const {gray,width,height,scale}=frame;
    let extreme=0, black=0;
    for (const value of gray) {
      if (value<54) black++;
      if (value<54 || value>207) extreme++;
    }
    if (black<gray.length*.04 || extreme<gray.length*.88) return faces;
    return faces.filter(face=>{
      if (!unconfirmed(face)) return true;
      const {leftEye:a,rightEye:b}=face.anchors, dx=(b.x-a.x)*scale, dy=(b.y-a.y)*scale;
      const span=Math.hypot(dx,dy);
      if (span<9) return true;
      const x=Math.round((a.x+b.x)*scale/2-.4*dy), y=Math.round((a.y+b.y)*scale/2+.4*dx);
      const radius=Math.ceil(span*.12);
      let dark=0, bright=0, cells=0;
      for (let row=Math.max(0,y-radius);row<=Math.min(height-1,y+radius);row++) {
        for (let col=Math.max(0,x-radius);col<=Math.min(width-1,x+radius);col++) {
          const value=gray[row*width+col];
          dark+=value<80; bright+=value>180; cells++;
        }
      }
      return !(dark>cells*.24 && bright>cells*.13);
    });
  }

  async function animationFaces(canvas, signal, {search=false,rotation=0,photographic=false,sequence=false}={}) {
    signal?.throwIfAborted();
    if (Math.min(canvas.width,canvas.height)<24) return [];
    let dense=[],denseReady=false;
    try {
      dense=window.ClownMesh.animationDetect ? await window.ClownMesh.animationDetect(canvas,{search,rotation},signal)
        : await window.ClownMesh.detect(canvas,'FRAME',undefined,signal);
      denseReady=true;
    }
    catch { signal?.throwIfAborted(); }
    dense=profileFacesFromMesh(dense,canvas.width,canvas.height);
    const frame=animationPixels(canvas), eyes=closeupEyes(frame);
    const faces=[...dense];
    const add=face=>{
      if (faces.length<8 && !nestedInMesh(face,dense) && !faces.some(other=>window.ClownMesh.sameFace(face,other))) faces.push(face);
    };
    for (const face of eyes) add(face);
    const borderFace=dense.find(({anchors:{nose}})=>nose.x<canvas.width*.28 || nose.x>canvas.width*.72);
    const edge=borderFace && {right:borderFace.anchors.nose.x<canvas.width/2, y:borderFace.anchors.nose.y};
    if (search || !faces.length || edge) {
      try {
        const detector=await loadDetector();
        const sparse=await detector?.detectMany?.(canvas,{search,edge,signal}) || [];
        signal?.throwIfAborted();
        for (const face of sparseFaces(sparse,frame)) {
          // A close-up can trigger a second tiny model face inside its pupil,
          // chin or foreground occluder. The paired eyes constrain its extent.
          if (eyes.some(large=>window.ClownMesh.faceAtPoint([large],face.anchors.nose))) continue;
          add(face);
        }
      } catch { signal?.throwIfAborted(); }
    }
    let drawn=window.ClownDrawing.fit(frame,faces);
    // In a photographic shot the edge of a chair or an ear can pass the
    // sparse model's eye test. A real eye has a dark band with lighter skin
    // on both sides. Keep meshes and traced illustration features intact.
    const previous=Array.isArray(photographic) ? photographic : [];
    if (dense.length || previous.length || photographic===true && drawn.length>1) {
      const mean=brightnessReader(frame.image);
      drawn=drawn.filter(face=>face.mesh || face.profile || face.inkLips || face.inkEyes ||
        !face.inferred || previous.some(known=>Math.hypot(known.anchors.nose.x-face.anchors.nose.x,
          known.anchors.nose.y-face.anchors.nose.y)<(known.profileSpan || Math.hypot(
          known.anchors.rightEye.x-known.anchors.leftEye.x,known.anchors.rightEye.y-known.anchors.leftEye.y))) ||
        hasTwoEyelids(face.anchors,frame.scale,mean));
    }
    if (!drawn.length && denseReady && search) drawn=await reflectedProfiles(canvas,signal);
    if (yuNetTrial && (search || drawn.length)) drawn=await yuNetFaces(canvas,frame,denseReady,signal,drawn);
    return sequence ? checkLineArtFaces(frame,drawn).filter(face=>
      !isSilhouette(face,frame) && !layeredAboveMesh(face,dense,previous)) : drawn;
  }

  async function fit(canvas, probe = false, signal) {
    signal?.throwIfAborted();
    if (Math.min(canvas.width, canvas.height) >= 24) {
      const maxFaces = probe ? 8 : (window.ClownMesh?.stillFaceLimit ?? 8);
      let timer, pixels, faces=[], denseReady=false, proposals=[];
      try {
        // The editor remains usable when the dense model download stalls.
        const found = await Promise.race([
          window.ClownMesh.detect(canvas, probe ? 'FRAME' : 'IMAGE', undefined, signal),
          new Promise(resolve => { timer = setTimeout(() => resolve(null), probe ? 800 : 15000); }),
        ]);
        if (found) {
          denseReady=true;
          faces=profileFacesFromMesh(found,canvas.width,canvas.height);
        }
      } catch {
        signal?.throwIfAborted();
      } finally {
        clearTimeout(timer);
      }
      try {
        // Check the remaining space for profiles whenever a frontal mesh
        // occupies only part of the shot, including vertical group portraits.
        const roomForOthers=faces.some(({anchors:a}) =>
          Math.hypot(a.rightEye.x-a.leftEye.x,a.rightEye.y-a.leftEye.y)<.34*Math.max(canvas.width,canvas.height));
        // A full batch of dense fits can use focused recovery directly,
        // skipping a second scan of the whole photo with the sparse detector.
        if (!faces.length || (!probe && roomForOthers && faces.length<8)) {
          const detector=probe ? window.ClownLandmarks : await loadDetector();
          signal?.throwIfAborted();
          proposals=await detector?.detectMany?.(canvas,{search:true,signal}) || [];
          signal?.throwIfAborted();
          pixels=animationPixels(canvas);
          let fallback=sparseFaces(proposals,pixels);
          if (!probe && !faces.length && !fallback.length && proposals.some(face=>face.confidence>.93)) {
            fallback=sparseFaces(proposals,pixels,true);
          }
          const meshFaces=[...faces];
          for (const candidate of fallback) {
            if (meshFaces.length && !candidate.profile) continue;
            if (nestedInMesh(candidate,meshFaces) || faces.some(face=>window.ClownMesh.sameFace(face,candidate))) continue;
            faces.push(candidate);
            if (faces.length>=maxFaces) break;
          }
        }
      } catch {
        signal?.throwIfAborted();
      }
      if (pixels) faces=window.ClownDrawing.fit(pixels,faces);
      if (!faces.length && !probe && denseReady) faces=await reflectedProfiles(canvas,signal);
      let fullImageHits;
      // Share the completed full-image pass between recovery and verification.
      // A cancelled pass and any focused crops use their own request signals.
      async function loadStillDetector() {
        const detector=await loadYuNet();
        if (!detector) return null;
        return {async detect(image, requestSignal, options) {
          requestSignal?.throwIfAborted();
          if (image!==canvas) return detector.detect(image,requestSignal,options);
          fullImageHits ??= await detector.detect(image,requestSignal,{groupTile:true,profileHints:true});
          return fullImageHits.filter(hit=>hit.confidence>=(options?.groupTile ? .81 : .90));
        }};
      }
      // Only the follow-up scans can consume lower-confidence hints.
      if (!probe && (yuNetTrial || !faces.length)) faces=await yuNetFaces(canvas,pixels,denseReady,signal,faces,loadStillDetector);
      if (!probe && (faces.length || denseReady)) {
        const options = {proposals,loadYuNet:loadStillDetector,signal,maxFaces,tileCache:new WeakMap()};
        try {
          if (faces.length && faces.length<maxFaces && window.ClownGroupRecovery) {
            const additions=await window.ClownGroupRecovery.recover(canvas,faces,options);
            faces=faces.concat(additions).slice(0,maxFaces);
          }
        } catch { signal?.throwIfAborted(); }
        try {
          if (faces.length && window.ClownStillEvidence) faces=await window.ClownStillEvidence.filter(canvas,faces,options);
          if (!faces.length && denseReady && window.ClownGroupRecovery?.recoverEmpty) {
            faces=await window.ClownGroupRecovery.recoverEmpty(canvas,options);
          }
        } catch { signal?.throwIfAborted(); }
        try {
          if (denseReady && faces.length<maxFaces && window.ClownEdgeProfile?.search) {
            const extra=await window.ClownEdgeProfile.search(canvas,faces,options);
            faces=faces.concat(extra).slice(0,maxFaces);
          }
        } catch { signal?.throwIfAborted(); }
        try {
          if (denseReady && faces.length<maxFaces && window.ClownGroupRecovery?.review) {
            const extra=await window.ClownGroupRecovery.review(canvas,faces,options);
            faces=faces.concat(extra).slice(0,maxFaces);
          }
        } catch { signal?.throwIfAborted(); }
        try {
          if (denseReady && faces.length<maxFaces && window.ClownRotatedStill) {
            const extra=await window.ClownRotatedStill.search(canvas,faces,options);
            faces=faces.concat(extra).slice(0,maxFaces);
          }
        } catch { signal?.throwIfAborted(); }
        // Only append independently verified, previously unplaced profiles.
        // Existing detector thresholds, ordering and animation fits stay intact.
        try {
          if (denseReady && faces.length<maxFaces && window.ClownGroupRecovery?.profiles) {
            const extra=await window.ClownGroupRecovery.profiles(canvas,faces,options,fullImageHits || []);
            faces=faces.concat(extra).slice(0,maxFaces);
          }
        } catch { signal?.throwIfAborted(); }
      }
      if (!probe) {
        // Ink can recover a character even if both human detectors missed it.
        try {
          if (window.ClownDrawing?.illustrated?.(pixels || animationPixels(canvas))) {
            faces=window.ClownDrawing.comics(animationPixels(canvas,1440),faces,maxFaces);
          }
        } catch { signal?.throwIfAborted(); }
        // Occlusion is optional and only runs on the final still-photo fits.
        try { await window.ClownOcclusion?.protect(canvas,faces,signal); }
        catch { signal?.throwIfAborted(); }
      }
      if (faces.length) {
        const anchors=faces[0].anchors;
        return {faces,anchors,sizes:measureSizes(canvas,anchors),estimated:true,detected:true};
      }
    }
    return probe ? null : approximateFit(canvas);
  }

  async function fitAnimation(source, signal) {
    signal.throwIfAborted();
    const probes = new AbortController();
    const stop = () => probes.abort();
    let best;
    let confirmedCount = 0;
    async function inspect(canvas, index) {
      const photographic = best?.faces.some(face => face.mesh && !face.inferred && !face.inkLips && !face.inkEyes);
      const faces = await animationFaces(canvas, probes.signal, {search:true,photographic,sequence:true});
      probes.signal.throwIfAborted();
      // A pair of weak proposals on a turning head can be its eye and ear.
      // Prefer a frame with independently measured features for user edits.
      // When every proposal is sparse, keep the most complete group we saw.
      const confirmed = faces.filter(face => (face.mesh && !face.inferred) ||
        face.inkLips?.length || face.inkEyes?.some(Boolean)).length;
      if (!faces.length || confirmed < confirmedCount ||
          (confirmed === confirmedCount && faces.length <= (best?.faces.length || 0))) return;
      confirmedCount = confirmed;
      // GIF and video decoders reuse their canvas on the next frame.
      let poster = canvas;
      if (index) {
        poster = document.createElement('canvas');
        poster.width = canvas.width;
        poster.height = canvas.height;
        poster.getContext('2d').drawImage(canvas, 0, 0);
      }
      const anchors = faces[0].anchors;
      best = {faces, anchors, poster, fitFrameIndex:index, sizes:measureSizes(poster, anchors), estimated:true, detected:true};
    }

    async function sample() {
      await inspect(source.poster, 0);
      // Prefer an early editable group shot. Preview and export still start at frame zero.
      const last = source.frameCount - 1;
      if (confirmedCount >= 2 || !last) return;
      const indices = [...new Set([0.14, 0.33, 0.5, 0.67, 0.85, 1].map(f => Math.round(last * f)))].filter(i => i > 0);
      for await (const {canvas, index} of source.frames(probes.signal, indices)) {
        await inspect(canvas, index);
        if (confirmedCount >= 2) break;
      }
    }

    // Keep the editor usable if fetching the models or seeking a video stalls.
    const stopped = new Promise(resolve => probes.signal.addEventListener('abort', resolve, {once:true}));
    signal.addEventListener('abort', stop, {once:true});
    const timer = setTimeout(stop, 15000);
    try {
      await Promise.race([sample(), stopped]);
      signal.throwIfAborted();
      return best || {...approximateFit(source.poster), poster:source.poster, fitFrameIndex:0};
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      stop();
    }
  }

  window.ClownPhoto = { load, fit, profileFromMesh, profileFacesFromMesh, animationFaces, drawingFaces, fitAnimation, fitVideo:fitAnimation,
    measureSizes, template, overlapsForehead };
})();
