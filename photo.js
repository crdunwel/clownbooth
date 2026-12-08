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
      throw new Error('Choose a JPG, PNG, or WebP photo.');
    }

    const image = new Image();
    // A data URL also works when the editor is opened directly from disk in
    // WebKit. The browser's image decoder applies the camera's EXIF rotation.
    await new Promise((resolve, reject) => {
      const reader = new FileReader();
      const fail = () => reject(new Error('Couldn’t open that photo. Try a JPG, PNG, or WebP.'));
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

  async function fit(canvas) {
    if (Math.min(canvas.width, canvas.height) >= 24) {
      try {
        const detector = await loadDetector();
        const face = await detector?.detect(canvas);
        if (face) return { anchors: face.anchors, estimated: true, detected: true };
      } catch {
        // The original contrast-based estimate also works without the detector.
      }
    }
    return approximateFit(canvas);
  }

  window.ClownPhoto = { load, fit };
})();
