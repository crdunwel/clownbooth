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

  async function fitVideo(source, signal) {
    signal.throwIfAborted();
    const first = await fit(source.poster, false, signal);
    signal.throwIfAborted();
    const initial = { ...first, poster: source.poster, fitFrameIndex: 0 };
    if (first.detected || source.frameCount === 1) return initial;

    // A clip can open on a title card. Try an early frame, then sample across
    // its duration. Export still starts at zero and includes the entire clip.
    const last = source.frameCount - 1;
    const indices = [...new Set([Math.min(3, last), Math.round(last / 4),
      Math.round(last / 2), last])].filter(index => index > 0).sort((a,b) => a-b);
    for await (const {canvas, index} of source.frames(signal, indices)) {
      const found = await fit(canvas, true, signal);
      signal.throwIfAborted();
      if (found?.detected) {
        // The source reuses its decoder canvas on subsequent seeks.
        const poster = document.createElement('canvas');
        poster.width = canvas.width;
        poster.height = canvas.height;
        poster.getContext('2d').drawImage(canvas, 0, 0);
        return { ...found, poster, fitFrameIndex: index };
      }
    }
    return initial;
  }

  window.ClownPhoto = { load, fit, fitVideo, measureSizes, template };
})();
