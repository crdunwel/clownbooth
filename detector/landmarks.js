import * as tf from '@tensorflow/tfjs-core';
import '@tensorflow/tfjs-backend-cpu';
import { load } from '@tensorflow-models/blazeface';
import graph from 'blaze:graph';
import weights from 'blaze:weights';

const size = 128;
let loading;

async function loadDetector() {
  await tf.setBackend('cpu');
  await tf.ready();
  return load({
    modelUrl: tf.io.fromMemory({ ...graph, weightData: weights.buffer }),
    maxFaces: 12, scoreThreshold: 0.82,
  });
}

function candidate(face, crop, width, height) {
  const stretch = crop.side / size;
  const points = face.landmarks.slice(0, 4).map(([x, y]) => ({
    x: crop.x + x * stretch, y: crop.y + y * stretch,
  }));
  if (points.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y) ||
      p.x < 0 || p.x > width || p.y < 0 || p.y > height)) return null;
  const [a, b, nose, mouth] = points;
  const [leftEye, rightEye] = a.x < b.x ? [a, b] : [b, a];
  const dx = rightEye.x - leftEye.x, dy = rightEye.y - leftEye.y;
  const span = Math.hypot(dx, dy);
  if (span < 3) return null;
  // Signed distance below the tilted eye line, in units of eye separation.
  const depth = p => ((p.y - leftEye.y) * dx - (p.x - leftEye.x) * dy) / (span * span);
  const noseDepth = depth(nose), mouthDepth = depth(mouth);
  if (noseDepth < -0.12 || mouthDepth < 0.20 || mouthDepth < noseDepth + 0.04) return null;
  const boxWidth = (face.bottomRight[0] - face.topLeft[0]) * stretch;
  const boxHeight = (face.bottomRight[1] - face.topLeft[1]) * stretch;
  const area = boxWidth * boxHeight;
  const confidence = face.probability[0];
  if (!Number.isFinite(area) || area <= 0 || !(confidence >= 0.82)) return null;
  const distance = Math.hypot(nose.x / width - 0.5, nose.y / height - 0.5);
  const center = {
    x: crop.x + (face.topLeft[0] + face.bottomRight[0]) * stretch / 2,
    y: crop.y + (face.topLeft[1] + face.bottomRight[1]) * stretch / 2,
  };
  return { anchors: { leftEye, rightEye, nose, mouth }, confidence, area, distance, center };
}

function pick(faces) {
  // Size dominates. Similar-sized detections favor confidence and proximity
  // to the photo center. All four points come from the same detection.
  const rank = f => f.area * (0.9 + 0.1 * f.confidence) / (1 + 0.035 * f.distance);
  return faces.reduce((best, next) => !best || rank(next) > rank(best) ? next : best, null);
}

async function detect(image) {
  const { width, height } = image;
  if (Math.min(width, height) < 24) return null;
  loading ??= loadDetector().catch(error => { loading = undefined; throw error; });
  const model = await loading;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  async function scan(crop) {
    ctx.fillStyle = '#a5a5a5';
    ctx.fillRect(0, 0, size, size);
    const s = size / crop.side;
    ctx.drawImage(image, -crop.x * s, -crop.y * s, width * s, height * s);
    const hits = await model.estimateFaces(canvas, false, false, true);
    return hits.map(hit => candidate(hit, crop, width, height)).filter(Boolean);
  }

  const side = Math.max(width, height);
  const full = await scan({ x: (width - side) / 2, y: (height - side) / 2, side });
  let best = pick(full);
  // A face in a wide shot can be very small in the 128-pixel network input.
  // Search overlapping crops if the whole-image pass finds no face.
  if (!best) {
    const tile = Math.min(side * 0.65, Math.min(width, height));
    const xs = [...new Set([0, width - tile])];
    const ys = [...new Set([0, height - tile])];
    for (const y of ys) {
      for (const x of xs) {
        await new Promise(resolve => setTimeout(resolve, 0));
        full.push(...await scan({ x, y, side: tile }));
      }
    }
    best = pick(full);
  }
  // Give small detections a larger share of the model input before reading
  // their feature positions. Match the refinement back to the same face.
  if (best && Math.sqrt(best.area) < side * 0.44) {
    const faceSize = Math.sqrt(best.area);
    const cropSide = faceSize * 2.5;
    await new Promise(resolve => setTimeout(resolve, 0));
    const hits = await scan({ x: best.center.x - cropSide / 2, y: best.center.y - cropSide / 2, side: cropSide });
    const refined = hits.filter(hit => Math.hypot(hit.center.x - best.center.x,
      hit.center.y - best.center.y) < faceSize * 0.3);
    const close = pick(refined);
    if (close) {
      // A small contribution from the wider view smooths scale-sensitive
      // shifts in the pupil and lip predictions without another inference.
      for (const name of Object.keys(best.anchors)) {
        const a = best.anchors[name], b = close.anchors[name];
        best.anchors[name] = { x: 0.2 * a.x + 0.8 * b.x, y: 0.2 * a.y + 0.8 * b.y };
      }
    }
  }
  return best ? { anchors: best.anchors, confidence: best.confidence } : null;
}
window.ClownLandmarks = { detect };
