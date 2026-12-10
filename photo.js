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
  function animationPixels(source) {
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 216 / Math.max(source.width, source.height));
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
    return {gray, width:canvas.width, height:canvas.height, scale, image, low:percentile(.05), high:percentile(.95)};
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
      pupils.push({x,y,diameter,glintX:(gx-x)/diameter,glintY:(gy-y)/diameter});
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

  // Sparse detectors can also mistake a lens, cheek or painted mark on a
  // confirmed face for a second, smaller face. Use the actual mesh outline;
  // neighboring people may still have overlapping detection rectangles.
  const headContour=[10,284,389,454,397,378,152,149,172,234,162,54];
  function nestedInMesh(face, dense) {
    const span=({anchors:a})=>Math.hypot(a.leftEye.x-a.rightEye.x,a.leftEye.y-a.rightEye.y);
    const {leftEye,rightEye,nose}=face.anchors;
    const midpoint={x:(leftEye.x+rightEye.x)/2,y:(leftEye.y+rightEye.y)/2};
    return dense.some(parent=>{
      const relativeSize=span(face)/span(parent);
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

  async function animationFaces(canvas, signal, {search=false,rotation=0}={}) {
    signal?.throwIfAborted();
    if (Math.min(canvas.width,canvas.height)<24) return [];
    let dense=[];
    try {
      dense=window.ClownMesh.animationDetect ? await window.ClownMesh.animationDetect(canvas,{search,rotation},signal)
        : await window.ClownMesh.detect(canvas,'FRAME',undefined,signal);
    }
    catch { signal?.throwIfAborted(); }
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
        const mean=brightnessReader(frame.image);
        for (const face of sparse) {
          if (!supportsSparseFace(face,frame,mean,sparse)) continue;
          // A close-up can trigger a second tiny model face inside its pupil,
          // chin or foreground occluder. The paired eyes constrain its extent.
          if (eyes.some(large=>window.ClownMesh.faceAtPoint([large],face.anchors.nose))) continue;
          add({anchors:face.anchors,confidence:face.confidence,inferred:true,detected:true});
        }
      } catch { signal?.throwIfAborted(); }
    }
    return faces;
  }

  async function fit(canvas, probe = false, signal) {
    signal?.throwIfAborted();
    if (Math.min(canvas.width, canvas.height) >= 24) {
      let timer;
      try {
        // Let the first photo use basic placement if the model download stalls.
        const faces = await Promise.race([
          window.ClownMesh.detect(canvas, probe ? 'FRAME' : 'IMAGE', undefined, signal),
          new Promise(resolve => { timer = setTimeout(() => resolve([]), probe ? 800 : 15000); }),
        ]);
        if (faces.length) return { faces, anchors: faces[0].anchors, sizes: measureSizes(canvas, faces[0].anchors), estimated: true, detected: true };
      } catch {
        signal?.throwIfAborted();
        // A browser without the dense runtime can still use the four-point detector.
      } finally {
        clearTimeout(timer);
      }
      try {
        const detector = probe ? window.ClownLandmarks : await loadDetector();
        signal?.throwIfAborted();
        const face = await detector?.detect(canvas);
        signal?.throwIfAborted();
        if (face) return { anchors: face.anchors, sizes: measureSizes(canvas, face.anchors), estimated: true, detected: true };
      } catch {
        signal?.throwIfAborted();
        // The original contrast-based estimate also works without the detector.
      }
    }
    return probe ? null : approximateFit(canvas);
  }

  async function fitAnimation(source, signal) {
    signal.throwIfAborted();
    const probes = new AbortController();
    const stop = () => probes.abort();
    let best;
    async function inspect(canvas, index) {
      const faces = await animationFaces(canvas, probes.signal, {search:true});
      probes.signal.throwIfAborted();
      if (!faces.length || faces.length <= (best?.faces.length || 0)) return;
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
      if (best?.faces.length >= 2 || !last) return;
      const indices = [...new Set([0.14, 0.33, 0.5, 0.67, 0.85, 1].map(f => Math.round(last * f)))].filter(i => i > 0);
      for await (const {canvas, index} of source.frames(probes.signal, indices)) {
        await inspect(canvas, index);
        if (best?.faces.length >= 2) break;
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

  window.ClownPhoto = { load, fit, animationFaces, fitAnimation, fitVideo:fitAnimation, measureSizes, template };
})();
