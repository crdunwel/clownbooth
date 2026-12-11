(() => {
  'use strict';

  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
  const neutral = { x: 0, y: -1, strength: 0 };
  let buffers;

  function canvas() {
    return document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  }

  function surface(ctx, w, h) {
    if (ctx.canvas.width !== w || ctx.canvas.height !== h) {
      ctx.canvas.width = w;
      ctx.canvas.height = h;
    } else {
      ctx.resetTransform();
      ctx.clearRect(0, 0, w, h);
    }
  }

  // Construct a crop in destination pixels, including rotated or mirrored canvases.
  function crop(ctx, anchors, extra) {
    const m = ctx.getTransform();
    const eyeX = (anchors.leftEye.x + anchors.rightEye.x) / 2;
    const eyeY = (anchors.leftEye.y + anchors.rightEye.y) / 2;
    const dx = anchors.rightEye.x - anchors.leftEye.x;
    const dy = anchors.rightEye.y - anchors.leftEye.y;
    const ox = m.a * eyeX + m.c * eyeY + m.e;
    const oy = m.b * eyeX + m.d * eyeY + m.f;
    const ux = m.a * dx + m.c * dy, uy = m.b * dx + m.d * dy;
    const vx = m.c * dx - m.a * dy, vy = m.d * dx - m.b * dy;
    const span = Math.min(Math.hypot(ux, uy), Math.hypot(vx, vy));
    if (!Number.isFinite(span) || span < 0.001) return null;
    const square = dx * dx + dy * dy;
    const local = p => ({x: ((p.x-eyeX)*dx + (p.y-eyeY)*dy)/square,
      y: ((p.y-eyeY)*dx - (p.x-eyeX)*dy)/square});
    const nose = local(anchors.nose), mouth = local(anchors.mouth);
    const height = Math.max(0.95, mouth.y + 0.5);
    let left = Math.min(-1.55, nose.x - 0.6, mouth.x - 1.3, nose.x * 0.55 - 1);
    let right = Math.max(1.55, nose.x + 0.6, mouth.x + 1.3, nose.x * 0.55 + 1);
    let top = Math.min(-1.45, nose.y - 0.6, mouth.y - 0.7, mouth.y * 0.29 - height);
    let bottom = Math.max(1.1, nose.y + 0.6, mouth.y + 0.7, mouth.y * 0.29 + height);
    for (const p of extra) {
      left=Math.min(left,p.x); right=Math.max(right,p.x);
      top=Math.min(top,p.y); bottom=Math.max(bottom,p.y);
    }
    const x = Math.max(0, Math.floor(ox + Math.min(ux*left,ux*right) + Math.min(vx*top,vx*bottom)) - 2);
    const y = Math.max(0, Math.floor(oy + Math.min(uy*left,uy*right) + Math.min(vy*top,vy*bottom)) - 2);
    const w = Math.min(ctx.canvas.width, Math.ceil(ox + Math.max(ux*left,ux*right) + Math.max(vx*top,vx*bottom)) + 2) - x;
    const h = Math.min(ctx.canvas.height, Math.ceil(oy + Math.max(uy*left,uy*right) + Math.max(vy*top,vy*bottom)) + 2) - y;
    return w > 0 && h > 0 ? {m,x,y,w,h,span,ux,uy,vx,vy,ox:ox-x,oy:oy-y} : null;
  }

  // Small area samples separate the broad fall of light from the skin's fine detail.
  // Use display luminance throughout: all inputs and pigments are 8-bit sRGB.
  function lightField(input, r) {
    const step = Math.max(3, Math.round(r.span * 0.13), Math.ceil(Math.max(r.w, r.h) / 96));
    const cols = Math.max(2, Math.ceil(r.w / step) + 1);
    const rows = Math.max(2, Math.ceil(r.h / step) + 1);
    const field = new Float32Array(rows * cols);
    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        let total = 0, weight = 0;
        for (let iy = -2; iy <= 2; iy++) {
          const py = clamp(Math.round((gy + iy / 4) * step), 0, r.h-1);
          for (let ix = -2; ix <= 2; ix++) {
            const px = clamp(Math.round((gx + ix / 4) * step), 0, r.w-1);
            const i = (py*r.w + px) * 4;
            const alpha = input[i+3];
            total += alpha * (input[i]*0.2126 + input[i+1]*0.7152 + input[i+2]*0.0722);
            weight += alpha;
          }
        }
        field[gy*cols + gx] = weight ? total/weight : -1;
      }
    }

    // Compare skin patches on either side of the nose and on the forehead.
    // Dark/light skin tones use their own reference, and eyes and lips are excluded.
    function sample(x, y) {
      const px = r.ox + r.ux*x + r.vx*y, py = r.oy + r.uy*x + r.vy*y;
      if (px < 0 || py < 0 || px >= r.w || py >= r.h) return -1;
      return field[Math.round(py/step)*cols + Math.round(px/step)];
    }
    function median(values, fallback) {
      const valid = values.filter(v => v >= 0).sort((a,b) => a-b);
      return valid.length ? (valid[(valid.length-1)>>1] + valid[valid.length>>1]) / 2 : fallback;
    }
    const cheek = side => [sample(side*0.56,0.31), sample(side*0.42,0.44),
      sample(side*0.54,0.54), sample(side*0.35,0.66)];
    const left = cheek(-1), right = cheek(1);
    const brow = [sample(-0.26,-0.42), sample(0,-0.42), sample(0.26,-0.42)];
    const reference = median([...left,...right,...brow], 128);
    for (let i=0; i<field.length; i++) if (field[i]<0) field[i]=reference;
    const x = (median(right,reference) - median(left,reference)) / (reference + 36);
    const y = (median([...left,...right],reference) - median(brow,reference)) / (reference + 36);
    const length = Math.hypot(x,y);
    const light = length > 0.035 ? { x: x/length, y: y/length, strength: clamp((length-0.035)*2,0,1) } : neutral;
    return {step,cols,field,reference,light};
  }

  function shade(pixels, original, r, lighting, overlayOnly) {
    const {step,cols,field,reference} = lighting;
    const {w,h} = r;
    const count = w * h;
    if (!buffers.coverage || buffers.coverage.length < count) buffers.coverage = new Uint8Array(count);
    const coverage = buffers.coverage;
    for (let i = 0; i < count; i++) coverage[i] = pixels[i * 4 + 3];
    const edge = clamp(Math.round(r.span*0.0045),1,3);
    const inv = 1/step;
    for (let y=0; y<h; y++) {
      const row = y*w, gy = y*inv, cell = Math.floor(gy)*cols, v = gy-Math.floor(gy);
      let a = 0, b = 0;
      for (let x=0; x<w; x++) {
        const k = row+x, i=k*4;
        if (x % step === 0) {
          const j=cell + Math.floor(x/step);
          a = field[j] + (field[j+cols]-field[j])*v;
          b = field[j+1] + (field[j+cols+1]-field[j+1])*v;
        }
        if (!coverage[k]) continue;
        if (!original[i+3]) { pixels[i+3]=0; continue; }
        const broad = a + (b-a)*(x%step)*inv;
        const luma = original[i]*0.2126 + original[i+1]*0.7152 + original[i+2]*0.0722;
        const detail = luma-broad;
        // Opaque stage paint follows the room's lighting while covering skin color and brows.
        const diffuse = clamp(1 + 0.50*(broad-reference)/(reference+36), 0.82,1.17);
        const grain = clamp(detail/(broad+36),-0.36,0.42);
        const gain = clamp(diffuse*(1+0.22*grain),0.78,1.21);
        const relief = clamp(detail*0.035,-2,3);
        pixels[i] = pixels[i]*gain + relief;
        pixels[i+1] = pixels[i+1]*gain + relief;
        pixels[i+2] = pixels[i+2]*gain + relief;
        // Dampen only the inside of a hard boundary. Pigment never spreads onto an eye or tooth.
        const min = Math.min(coverage[row+Math.max(0,x-edge)],coverage[row+Math.min(w-1,x+edge)],
          coverage[Math.max(0,y-edge)*w+x],coverage[Math.min(h-1,y+edge)*w+x]);
        const alpha = coverage[k] - (coverage[k]-min)*0.12;
        pixels[i+3] = alpha * (overlayOnly ? original[i+3]/255 : 1);
      }
    }
  }

  function apply(ctx, anchors, paint, source = null, overlayOnly = false, extra = []) {
    const r = crop(ctx, anchors, extra);
    if (!r) return;
    if (!buffers) buffers = {photo:canvas(), pigment:canvas()};
    const {photo,pigment} = buffers;
    let original, lighting;
    try {
      surface(photo,r.w,r.h);
      if (source) {
        photo.setTransform(r.m.a,r.m.b,r.m.c,r.m.d,r.m.e-r.x,r.m.f-r.y);
        photo.drawImage(source,0,0);
      } else {
        photo.drawImage(ctx.canvas,r.x,r.y,r.w,r.h,0,0,r.w,r.h);
      }
      original = photo.getImageData(0,0,r.w,r.h).data;
      lighting = lightField(original,r);
    } catch {
      // Image security restrictions may prohibit reading a third-party canvas.
      photo.canvas.width = r.w;
      lighting = null;
    }

    function readPixel(x, y) {
      const px = Math.floor(r.m.a*x + r.m.c*y + r.m.e - r.x);
      const py = Math.floor(r.m.b*x + r.m.d*y + r.m.f - r.y);
      if (px < 0 || px >= r.w || py < 0 || py >= r.h) return null;
      const index = (py*r.w + px)*4;
      return original[index+3] > 127 ? [original[index], original[index+1], original[index+2]] : null;
    }

    surface(pigment,r.w,r.h);
    pigment.save();
    pigment.setTransform(r.m.a,r.m.b,r.m.c,r.m.d,r.m.e-r.x,r.m.f-r.y);
    try { paint(pigment,lighting?.light || neutral,source && original ? readPixel : null); }
    finally { pigment.restore(); }
    if (lighting) {
      const image = pigment.getImageData(0,0,r.w,r.h);
      shade(image.data,original,r,lighting,overlayOnly);
      pigment.putImageData(image,0,0);
    }
    ctx.save();
    ctx.resetTransform();
    ctx.globalCompositeOperation = overlayOnly ? 'source-over' : 'source-atop';
    ctx.drawImage(pigment.canvas,r.x,r.y);
    ctx.restore();
  }

  window.ClownMaterial = { apply };
})();
