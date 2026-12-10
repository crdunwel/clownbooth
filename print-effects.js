(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const dialog = $('print-effect-dialog');
  const preview = $('effect-preview');
  const stage = $('effect-stage');
  const status = $('effect-status');
  const download = $('effect-download');
  const motion = $('effect-motion');
  const retry = $('effect-retry');
  const loading = $('effect-loading');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const clamp = (number, min, max) => Math.min(max, Math.max(min, number));
  const asset = name => window.ClownAssets.url('assets/effects/' + name);
  let active = null;
  let segmenter;
  let frameRequest = 0;

  function surface(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }

  function scaledImage(image, width, height) {
    const canvas = surface(width, height);
    const ctx = canvas.getContext('2d', {willReadFrequently:true});
    ctx.drawImage(image, 0, 0, width, height);
    return canvas;
  }

  async function localFile(url) {
    const response = await fetch(url);
    if (!response.ok) throw Error('Could not open local model');
    return new Uint8Array(await response.arrayBuffer());
  }

  function getSegmenter() {
    if (!segmenter) {
      segmenter = localFile(asset('selfie.tflite')).then(modelAssetBuffer =>
        window.ClownVision.create((sdk, fileset) =>
          sdk.ImageSegmenter.createFromOptions(fileset, {
            baseOptions: {modelAssetBuffer, delegate:'CPU'}, runningMode:'IMAGE',
            outputConfidenceMasks:true, outputCategoryMask:false
          }))).catch(error => { segmenter = null; throw error; });
    }
    return segmenter;
  }

  function personMask(task, source) {
    // Limit the confidence buffer to a preview size and retain the original for export.
    const scale = Math.min(1, 640 / Math.max(source.width, source.height));
    const input = scaledImage(source, Math.max(1, Math.round(source.width * scale)), Math.max(1, Math.round(source.height * scale)));
    const result = task.segment(input);
    try {
      const masks = result.confidenceMasks;
      const layer = masks[masks.length === 1 ? 0 : 1];
      const values = layer.getAsFloat32Array();
      const mask = surface(layer.width, layer.height);
      const ctx = mask.getContext('2d');
      const img = ctx.createImageData(mask.width, mask.height);
      let count = 0;
      let left = mask.width, top = mask.height, right = 0, bottom = 0;
      for (let p = 0; p < values.length; p++) {
        // Keep an anti-aliased edge while removing weak background confidence.
        const t = clamp((values[p] - .12) / .76, 0, 1);
        const a = Math.round(255 * t * t * (3 - 2 * t));
        img.data[p * 4 + 3] = a;
        if (a > 40) {
          const x = p % mask.width, y = Math.floor(p / mask.width);
          left = Math.min(left, x); right = Math.max(right, x);
          top = Math.min(top, y); bottom = Math.max(bottom, y);
          count++;
        }
      }
      if (count < Math.max(10, values.length * .002)) throw Error('NO_PERSON');
      ctx.putImageData(img, 0, 0);
      return {canvas:mask, bounds:{left, top, right:right+1, bottom:bottom+1}};
    } finally {
      result.close();
    }
  }

  function makeSticker(painted, mask) {
    const sw = painted.width, sh = painted.height;
    const mx = sw / mask.canvas.width, my = sh / mask.canvas.height;
    const b = mask.bounds;
    const x = Math.max(0, Math.floor(b.left * mx) - 2), y = Math.max(0, Math.floor(b.top * my) - 2);
    const w = Math.min(sw - x, Math.ceil(b.right * mx) - x + 2);
    const h = Math.min(sh - y, Math.ceil(b.bottom * my) - y + 2);
    const border = Math.max(3, Math.round(Math.min(w, h) * .018));
    const pad = border + 3;
    const cutout = surface(w, h);
    const ctx = cutout.getContext('2d');
    ctx.drawImage(painted, x, y, w, h, 0, 0, w, h);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(mask.canvas, -x, -y, sw, sh);
    const result = surface(w + 2 * pad, h + 2 * pad);
    const sticker = result.getContext('2d');
    // The union of shifted alpha masks gives a rounded, opaque die-cut border.
    const steps = Math.max(20, Math.ceil(border * 2));
    for (let i = 0; i < steps; i++) {
      const angle = i * 2 * Math.PI / steps;
      sticker.drawImage(cutout, pad + border * Math.cos(angle), pad + border * Math.sin(angle));
    }
    sticker.globalCompositeOperation = 'source-in';
    sticker.fillStyle = '#fff7df';
    sticker.fillRect(0, 0, result.width, result.height);
    sticker.globalCompositeOperation = 'source-over';
    sticker.drawImage(cutout, pad, pad);
    return result;
  }

  // File-origin WebKit workers cannot fetch the page's model Blob URLs. The
  // owning document supplies its pinned runtime and transfers the model bytes.
  function runDepthWorker() {
    self.onmessage = async event => {
      try {
        const {graph,weights,rgb} = event.data;
        await tf.setBackend('cpu');
        await tf.ready();
        const model = await tf.loadGraphModel(tf.io.fromMemory({
          modelTopology:graph.modelTopology, signature:graph.signature,
          weightSpecs:graph.weightsManifest.flatMap(g => g.weights), weightData:weights
        }));
        const input = tf.tensor4d(rgb, [1,256,192,3]);
        const output = model.predict(input);
        const data = Float32Array.from(await output.data());
        input.dispose(); output.dispose(); model.dispose();
        self.postMessage({data}, [data.buffer]);
      } catch (error) {
        self.postMessage({error:error.message || 'Depth model unavailable'});
      }
    };
  }

  async function portraitDepth(source, mask, signal) {
    const w = 192, h = 256;
    const image = scaledImage(source, w, h).getContext('2d').getImageData(0,0,w,h).data;
    const foreground = scaledImage(mask.canvas, w, h).getContext('2d').getImageData(0,0,w,h).data;
    const rgb = new Float32Array(w * h * 3);
    for (let p = 0; p < w*h; p++) {
      if (foreground[p*4+3] < 128) continue;
      rgb[p*3] = image[p*4]/255;
      rgb[p*3+1] = image[p*4+1]/255;
      rgb[p*3+2] = image[p*4+2]/255;
    }
    async function readAsset(file, format) {
      const response = await fetch(asset(file), {signal});
      if (!response.ok) throw Error('Depth model unavailable');
      return response[format]();
    }
    const [runtime, graph, weights] = await Promise.all([
      readAsset('tf.min.js','blob'), readAsset('portrait-depth.json','json'), readAsset('portrait-depth.bin','arrayBuffer')
    ]);
    const program = URL.createObjectURL(new Blob([runtime,'\n;(',runDepthWorker.toString(),')()'],{type:'text/javascript'}));
    let worker;
    return new Promise((resolve,reject) => {
      const stop = () => { worker?.terminate(); URL.revokeObjectURL(program); signal.removeEventListener('abort',abort); };
      const abort = () => { stop(); reject(new DOMException('Closed','AbortError')); };
      if (signal.aborted) { abort(); return; }
      signal.addEventListener('abort',abort,{once:true});
      try {
        worker = new Worker(program);
        worker.onerror = () => { stop(); reject(Error('Could not start the depth worker')); };
        worker.onmessage = ({data}) => {
          stop();
          if (data.error) reject(Error(data.error));
          else resolve(data.data);
        };
        worker.postMessage({graph,weights,rgb},[weights,rgb.buffer]);
      } catch (error) {
        stop(); reject(error);
      }
    });
  }

  function depthImage(raw, mask) {
    const w = 192, h = 256;
    const alpha = scaledImage(mask.canvas, w, h).getContext('2d').getImageData(0,0,w,h).data;
    const range = [];
    for (let i=0;i<raw.length;i++) if(alpha[i*4+3]>192 && Number.isFinite(raw[i])) range.push(raw[i]);
    if (!range.length) throw Error('Missing depth');
    range.sort((a,b)=>a-b);
    const min = range[Math.floor((range.length-1)*.02)], max = range[Math.floor((range.length-1)*.98)];
    const canvas=surface(w,h), ctx=canvas.getContext('2d'), pixels=ctx.createImageData(w,h);
    for(let i=0;i<raw.length;i++) {
      // Smaller distances are closer to the camera. Scale the visible depth range.
      const nearness = 1 - clamp((raw[i]-min)/Math.max(.01,max-min),0,1);
      pixels.data[i*4] = Math.round(255*nearness);
      pixels.data[i*4+3] = 255;
    }
    ctx.putImageData(pixels,0,0);
    return canvas;
  }

  function coverBehind(color, alpha, w, h) {
    // Pull nearby visible background into the thin strip revealed when the subject moves.
    const back = new Uint8ClampedArray(color);
    const seen = new Uint8Array(w*h);
    const queue = new Int32Array(w*h);
    let head = 0, tail = 0;
    // Sample clear background a few pixels outside the matte. Edge pixels can
    // contain hair or clothing and would otherwise streak into the revealed gap.
    const inset = Math.max(2, Math.round(Math.min(w,h)*.012));
    for (let y=0,p=0;y<h;y++) for(let x=0;x<w;x++,p++) {
      if (alpha[p*4+3] >= 18) continue;
      const neighbors = [
        y*w+Math.max(0,x-inset), y*w+Math.min(w-1,x+inset),
        Math.max(0,y-inset)*w+x, Math.min(h-1,y+inset)*w+x
      ];
      if(neighbors.every(i=>alpha[i*4+3]<18)) { seen[p]=1; queue[tail++]=p; }
    }
    function extend(p,n) {
      if(seen[n]) return;
      seen[n]=1; queue[tail++]=n;
      for(let c=0;c<3;c++) back[n*4+c]=back[p*4+c];
    }
    while(head<tail) {
      const p=queue[head++], x=p%w;
      if(x>0) extend(p,p-1);
      if(x+1<w) extend(p,p+1);
      if(p>=w) extend(p,p-w);
      if(p+w<w*h) extend(p,p+w);
    }
    return back;
  }

  function movingPrint(snapshot, mask, raw) {
    const {frame, painted, photoRect:r} = snapshot;
    const scale = Math.min(1, 560 / Math.max(frame.width, frame.height));
    const out = scaledImage(frame, Math.max(1,Math.round(frame.width*scale)),Math.max(1,Math.round(frame.height*scale)));
    const left = Math.round(r.x*scale), top = Math.round(r.y*scale);
    const w = Math.max(1,Math.round((r.x+r.width)*scale)-left);
    const h = Math.max(1,Math.round((r.y+r.height)*scale)-top);
    // Give transparent photo pixels the paper color visible in the framed print.
    // GIF transparency is reserved for pixels that stay unchanged between frames.
    const textureCtx = scaledImage(painted,w,h).getContext('2d');
    textureCtx.globalCompositeOperation='destination-over';
    textureCtx.drawImage(frame,0,0,1,1,0,0,w,h);
    const texture = textureCtx.getImageData(0,0,w,h).data;
    const alpha = scaledImage(mask.canvas,w,h).getContext('2d').getImageData(0,0,w,h).data;
    const depth = scaledImage(depthImage(raw,mask),w,h).getContext('2d').getImageData(0,0,w,h).data;
    const behind = coverBehind(texture,alpha,w,h);
    const ctx = out.getContext('2d');
    const pixels = ctx.createImageData(w,h);
    const span = Math.min(w,h)*.025;
    function sampleIndex(x,y) {
      return (clamp(Math.round(y),0,h-1)*w+clamp(Math.round(x),0,w-1))*4;
    }
    function render(horizontal, vertical) {
      const dx=horizontal*span, dy=vertical*span;
      if (Math.abs(dx)+Math.abs(dy)<.01) {
        pixels.data.set(texture);
        ctx.putImageData(pixels,left,top);
        return out;
      }
      for(let y=0,p=0;y<h;y++) for(let x=0;x<w;x++,p+=4) {
        const seed=sampleIndex(x-dx*.7,y-dy*.7);
        const shift=.45 + depth[seed]/255*.9;
        const sx=x-dx*shift, sy=y-dy*shift;
        const i=sampleIndex(sx,sy);
        const a=(sx<0 || sy<0 || sx>w-1 || sy>h-1) ? 0 : alpha[i+3]/255;
        const j=sampleIndex(x+dx*.12,y+dy*.12);
        for(let c=0;c<3;c++) pixels.data[p+c]=a*texture[i+c]+(1-a)*behind[j+c];
        pixels.data[p+3]=255;
      }
      ctx.putImageData(pixels,left,top);
      return out;
    }
    return {render, width:out.width, height:out.height};
  }

  const png = canvas => new Promise((resolve,reject) =>
    canvas.toBlob(blob => blob ? resolve(blob) : reject(Error('PNG encoding unavailable')), 'image/png'));
  const nextFrame = () => new Promise(resolve=>setTimeout(resolve,0));
  const orbit = angle => [Math.sin(angle), .45*Math.sin(2*angle)];
  // Quantize once so stationary colors (especially the print's lettering) stay
  // identical across frames. An unused palette index skips unchanged pixels.
  function runGifWorker() {
    const codec = self.exports;
    const encoder = codec.GIFEncoder();
    const colorCache = new Uint16Array(64 * 64 * 64);
    const occupied = new Uint8Array(65536);
    let palette, previous, displayed;

    function clipPalette(pixels) {
      // Preserve nearby colors in illustrations, including a few pixels of paint.
      // Bound the number of bins merged by the quantizer on full-color video.
      occupied.fill(0);
      let count = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const key = ((pixels[i] >>> 3) << 11) | ((pixels[i+1] >>> 2) << 5) | (pixels[i+2] >>> 3);
        if (occupied[key]) continue;
        occupied[key] = 1;
        if (++count > 4096) return codec.quantize(pixels, 255, {format:'rgb444'});
      }
      return codec.quantize(pixels, 255, {format:'rgb565'});
    }

    function encodeClipFrame(pixels, width, height, delay, repeat) {
      palette = clipPalette(pixels);
      colorCache.fill(0);
      const indices = indexFrame(pixels), transparentIndex = palette.length;
      const previousFrame = Boolean(displayed);
      if (!displayed) displayed = new Uint32Array(indices.length);
      const colors = palette.map(([r,g,b]) => (r << 16) | (g << 8) | b);
      for (let p = 0; p < indices.length; p++) {
        const color = colors[indices[p]];
        if (previousFrame) {
          const old = displayed[p];
          if (old === color) { indices[p] = transparentIndex; continue; }
          const i = p*4, r = pixels[i], g = pixels[i+1], b = pixels[i+2];
          const oldError = (r-(old>>>16))**2 + (g-((old>>>8)&255))**2 + (b-(old&255))**2;
          // Compare with the *current original*. This keeps a stationary lip
          // from flashing between palette entries without accumulating a trail.
          if (oldError <= 100) {
            const error = (r-(color>>>16))**2 + (g-((color>>>8)&255))**2 + (b-(color&255))**2;
            if (oldError <= error+9) { indices[p] = transparentIndex; continue; }
          }
        }
        displayed[p] = color;
      }
      encoder.writeFrame(indices, width, height, {palette:palette.concat([[0,0,0]]), delay, repeat,
        dispose:1, transparent:previousFrame, transparentIndex});
    }

    function indexFrame(pixels) {
      const indices = new Uint8Array(pixels.length / 4);
      for (let p = 0; p < indices.length; p++) {
        const i = p * 4;
        // Six bits per channel keeps the lookup small and deterministic.
        const r = pixels[i] >>> 2, g = pixels[i + 1] >>> 2, b = pixels[i + 2] >>> 2;
        const key = (r << 12) | (g << 6) | b;
        if (!colorCache[key]) {
          colorCache[key] = 1 + codec.nearestColorIndex(palette, [r * 4 + 2, g * 4 + 2, b * 4 + 2]);
        }
        indices[p] = colorCache[key] - 1;
      }
      return indices;
    }

    self.onmessage = ({data}) => {
      try {
        const {pixels, width, height, delay, repeat, last} = data;
        if (data.localPalette) {
          encodeClipFrame(pixels, width, height, delay, repeat);
        } else {
          const first = !palette;
          if (first) palette = codec.quantize(pixels, 255, {format:'rgb565'});
          const indices = indexFrame(pixels);
          const transparentIndex = palette.length;
          const frame = indices.slice();
          if (previous) {
            for (let p = 0; p < frame.length; p++) {
              if (frame[p] === previous[p]) frame[p] = transparentIndex;
            }
          }
          previous = indices;
          encoder.writeFrame(frame, width, height, {
            palette:first ? palette.concat([[0,0,0]]) : undefined,
            delay, repeat, dispose:1, transparent:!first, transparentIndex
          });
        }
        if (last) {
          encoder.finish();
          const bytes = encoder.bytesView();
          self.postMessage({bytes}, [bytes.buffer]);
        } else {
          self.postMessage({ready: true});
        }
      } catch (error) {
        self.postMessage({error: error.message || 'GIF encoding failed'});
      }
    };
  }

  function animatedGif(view, signal, onFrame) {
    const frameCount = 24;
    return encodeFrames({frameCount, repeat:0, signal, onFrame,
      next:index => ({canvas:view.render(...orbit(index * 2 * Math.PI / frameCount)), delay:100})});
  }

  async function encodeFrames({frameCount, repeat, next, signal, onFrame, localPalette = false}) {
    const response = await fetch(asset('gifenc.js'), {signal});
    if (!response.ok) throw Error('Could not open GIF encoder');
    const codec = await response.blob();
    signal.throwIfAborted();
    // Inline the local codec into its worker so portable file:// pages work too.
    const program = URL.createObjectURL(new Blob([
      'self.exports = {};\n', codec, '\n;(', runGifWorker.toString(), ')();'
    ], {type: 'text/javascript'}));
    let worker;
    try {
      worker = new Worker(program);
      return await new Promise((resolve, reject) => {
        let completed = 0, busy = false, closed = false, pending;
        const abort = () => fail(new DOMException('Closed','AbortError'));
        signal.addEventListener('abort',abort,{once:true});
        function fail(error) {
          closed = true;
          signal.removeEventListener('abort',abort);
          reject(error);
        }
        // Quantize one frame in the worker while the main thread tracks the
        // next. Only one upcoming pixel buffer can be waiting for the worker.
        async function prepare(index) {
          try {
            const {canvas,delay} = await next(index);
            if (closed) return;
            signal.throwIfAborted();
            const {width,height} = canvas;
            const pixels = canvas.getContext('2d').getImageData(0,0,width,height).data;
            pending = {pixels,width,height,delay,repeat,localPalette,last:index+1 === frameCount};
            sendReady();
          } catch (error) { fail(error); }
        }
        function sendReady() {
          if (busy || !pending || closed) return;
          busy = true;
          worker.postMessage(pending,[pending.pixels.buffer]);
          pending = null;
          if (completed+1 < frameCount) prepare(completed+1);
        }
        worker.onerror = () => fail(Error('Could not run GIF encoder'));
        worker.onmessage = ({data}) => {
          if (closed) return;
          if (data.error) { fail(Error(data.error)); return; }
          busy = false;
          completed++;
          onFrame?.(completed,frameCount);
          if (data.bytes) {
            closed = true;
            signal.removeEventListener('abort',abort);
            resolve(new Blob([data.bytes],{type:'image/gif'}));
          } else {
            sendReady();
          }
        };
        prepare(0);
      });
    } finally {
      worker?.terminate();
      URL.revokeObjectURL(program);
    }
  }

  function display(canvas) {
    if(preview.width!==canvas.width || preview.height!==canvas.height) {
      preview.width=canvas.width; preview.height=canvas.height;
    }
    const ctx=preview.getContext('2d');
    ctx.clearRect(0,0,preview.width,preview.height);
    ctx.drawImage(canvas,0,0);
    preview.hidden=false;
  }

  function stopPlaying() {
    cancelAnimationFrame(frameRequest); frameRequest=0;
    if(active) active.playing=false;
    motion.textContent='Play motion';motion.setAttribute('aria-pressed','false');
  }
  function play() {
    const state=active;
    if(!state?.view || state.exporting) return;
    stopPlaying();
    state.playing=true;
    motion.textContent='Pause motion';motion.setAttribute('aria-pressed','true');
    const start=performance.now();
    let last=-100;
    function tick(now) {
      if(active!==state || !state.playing || !dialog.open) return;
      if(now-last>52) {
        [state.x,state.y]=orbit((now-start)*2*Math.PI/2400);
        display(state.view.render(state.x,state.y));last=now;
      }
      frameRequest=requestAnimationFrame(tick);
    }
    frameRequest=requestAnimationFrame(tick);
  }
  function halt() {
    stopPlaying();
    if(active) active.controller.abort();
    active=null;
    preview.width=preview.height=1;
    preview.hidden=true;
  }

  function inProgress(state, text) {
    if(active!==state) return;
    loading.textContent=text;
    loading.hidden=false;
  }

  async function prepare(state) {
    download.disabled=true; retry.hidden=true; motion.hidden=true; motion.disabled=false;
    status.textContent=''; loading.hidden=false; preview.hidden=true;
    try {
      inProgress(state, 'Cutting out your portrait…');
      const task=await getSegmenter();
      if(active!==state) return;
      await nextFrame();
      if(active!==state) return;
      const mask=personMask(task,state.snapshot.source);
      if(state.kind==='sticker') {
        state.sticker=makeSticker(state.snapshot.painted,mask);
        display(state.sticker);
        status.textContent='Transparent PNG with a cream outline.';
      } else {
        inProgress(state,'Finding the depth in your portrait…');
        const raw=await portraitDepth(state.snapshot.source,mask,state.controller.signal);
        if(active!==state) return;
        state.view=movingPrint(state.snapshot,mask,raw);
        display(state.view.render(0,0));
        motion.hidden=false;
        status.textContent='Drag the print or use the arrow keys to tilt it.';
        if(!reduced.matches) play();
      }
      if(active!==state) return;
      loading.hidden=true; download.disabled=false;
    } catch(error) {
      if(active!==state || state.controller.signal.aborted) return;
      loading.hidden=true;
      retry.hidden=false;
      status.textContent=error.message==='NO_PERSON' ?
        'The booth couldn’t find a person to cut out. Try a closer portrait with a clearer background.' :
        'The effect couldn’t finish on this device. Try again or save the still print.';
    }
  }
  function open(kind,snapshot) {
    if(!['sticker','animate'].includes(kind) || !snapshot) return;
    halt();
    const animate=kind==='animate';
    const state={kind,snapshot,controller:new AbortController(),x:0,y:0};
    active=state;
    stage.dataset.kind=kind;
    $('effect-title').textContent=animate?'Moving Polaroid':'Portrait sticker';
    download.textContent=animate?'Save animated GIF':'Save sticker PNG';
    preview.setAttribute('aria-label',animate?'Moving framed portrait. Drag or use arrow keys to tilt.':'Clown portrait sticker on a transparent background');
    if(animate) preview.tabIndex=0; else preview.removeAttribute('tabindex');
    if(!dialog.open) dialog.showModal();
    prepare(state);
  }
  retry.addEventListener('click',()=>{if(active) open(active.kind,active.snapshot);});
  motion.addEventListener('click',()=>{if(active?.playing) stopPlaying(); else play();});
  reduced.addEventListener('change',event=>{if(event.matches && active?.playing){stopPlaying();display(active.view.render(0,0));}});
  document.addEventListener('visibilitychange',()=>{if(document.hidden && active?.playing) stopPlaying();});
  $('effect-close').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('close',()=>{if(!dialog.open) halt();});
  dialog.addEventListener('click',event=>{if(event.target===dialog){
    const r=dialog.getBoundingClientRect();
    if(event.clientX<r.left || event.clientX>r.right || event.clientY<r.top || event.clientY>r.bottom) dialog.close();
  }});

  function tilt(x,y) {
    if(!active?.view || active.exporting) return;
    stopPlaying();
    active.x=clamp(x,-1,1);active.y=clamp(y,-1,1);
    display(active.view.render(active.x,active.y));
  }
  preview.addEventListener('pointerdown',event=>{
    if(!active?.view || active.exporting || active.drag) return;
    stopPlaying();
    active.drag={id:event.pointerId,x:event.clientX,y:event.clientY,startX:active.x,startY:active.y};
    preview.setPointerCapture(event.pointerId);
  });
  preview.addEventListener('pointermove',event=>{
    const drag=active?.drag;
    if(drag?.id!==event.pointerId) return;
    const r=preview.getBoundingClientRect();
    tilt(drag.startX+3*(event.clientX-drag.x)/r.width,drag.startY+3*(event.clientY-drag.y)/r.height);
  });
  preview.addEventListener('lostpointercapture',()=>{if(active) active.drag=null;});
  preview.addEventListener('keydown',event=>{
    if(!active?.view || active.exporting) return;
    const direction={ArrowLeft:[-.25,0],ArrowRight:[.25,0],ArrowUp:[0,-.25],ArrowDown:[0,.25]}[event.key];
    if(direction) {event.preventDefault();tilt(active.x+direction[0],active.y+direction[1]);}
    if(event.key==='Home') {event.preventDefault();tilt(0,0);}
  });

  download.addEventListener('click',async()=>{
    const state=active;
    if(!state || state.exporting || (!state.view && !state.sticker)) return;
    state.exporting=true;download.disabled=true;motion.disabled=true;
    stopPlaying();
    try {
      if(!state.blob) state.blob=state.sticker ? await png(state.sticker) :
        await animatedGif(state.view,state.controller.signal,(n,total)=>{
          if(active===state && (n===1 || n%4===0)) status.textContent='Preparing the loop… '+Math.round(n*100/total)+'%';
        });
      if(active!==state || !dialog.open) return;
      const filename=state.snapshot.filename || window.ClownSave.filename(state.snapshot.name, '', state.kind);
      status.textContent=state.sticker?'Sticker PNG ready.':'Your looping GIF is ready.';
      await window.ClownSave.deliver(state.blob, filename, download);
    } catch(error) {
      if(active===state && !state.controller.signal.aborted) status.textContent='Couldn’t create the download. Try saving again.';
    } finally {
      if(active===state) {
        state.exporting=false;download.disabled=false;motion.disabled=false;
        if(state.view) display(state.view.render(state.x,state.y));
      }
    }
  });
  window.ClownPrintEffects={open, encodeFrames};
})();
