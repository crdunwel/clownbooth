(() => {
  'use strict';
  const cache = new WeakMap();
  const el = id => document.getElementById(id);
  const schedule = ms => new Promise(resolve => setTimeout(resolve, ms));
  function copy(image, maxEdge = Infinity) {
    const scale = Math.min(1, maxEdge / Math.max(image.width,image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width*scale));
    canvas.height = Math.max(1, Math.round(image.height*scale));
    canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
    return canvas;
  }
  function clock(ms) {
    const ds = Math.floor(ms/100);
    return Math.floor(ds/600) + ':' + String(Math.floor(ds/10)%60).padStart(2,'0') + '.' + ds%10;
  }
  window.ClownMoments = function open(source, start, onSeek, onBusy, onError) {
    const rail = el('moment-position'), thumbs = el('moment-thumbs');
    const lifetime = new AbortController();
    let request, timer, selectedIndex = start;
    const pinButtons = new Map();
    const times = [0];
    for (const delay of source.delays) times.push(times.at(-1) + Math.max(0,delay));
    const last = source.frameCount-1;
    rail.max = last;
    function readout(index) {
      pinButtons.get(selectedIndex)?.setAttribute('aria-current','false');
      selectedIndex = index;
      pinButtons.get(index)?.setAttribute('aria-current','step');
      rail.value = index;
      el('moment-time').value = clock(times[index]) + ' / ' + clock(times.at(-1));
      rail.setAttribute('aria-valuetext',clock(times[index]) + ', frame ' + (index+1));
    }
    readout(start);
    let images = cache.get(source);
    if (!images) { images = {thumbs:new Map(),full:new Map()}; cache.set(source,images); }
    const indices = [...new Set(Array.from({length:Math.min(7,source.frameCount)},(_,i) =>
      Math.round(last*i/Math.min(6,last))))];
    thumbs.replaceChildren();
    const cells = indices.map(index => {
      const cell = images.thumbs.get(index) || document.createElement('canvas');
      thumbs.append(cell);
      return cell;
    });
    // A single pass through the compositor builds the strip. Reopening reuses it.
    async function fillStrip() {
      const missing = indices.filter(index => !images.thumbs.has(index));
      if (!missing.length) return;
      await schedule(50);
      for await (const {canvas,index} of source.frames(lifetime.signal,missing)) {
        lifetime.signal.throwIfAborted();
        const thumb=copy(canvas,100);
        images.thumbs.set(index,thumb);
        cells[indices.indexOf(index)].replaceWith(thumb);
      }
    }
    fillStrip().catch(()=>{});
    async function seek(index, signal) {
      let canvas = index === (source.fitFrameIndex||0) ? source.fitPoster : images.full.get(index);
      if (!canvas) {
        for await (const frame of source.frames(signal,[index])) { canvas=copy(frame.canvas); break; }
        if (!canvas) throw Error('This frame could not be opened.');
        images.full.set(index,canvas);
        if (images.full.size > 4) images.full.delete(images.full.keys().next().value);
      }
      signal.throwIfAborted();
      await onSeek(index,canvas,signal);
    }
    function select(index, immediate=false) {
      readout(index);
      request?.abort();
      clearTimeout(timer);
      request = new AbortController();
      const signal=request.signal;
      onBusy(index);
      timer=setTimeout(()=>seek(index,signal).catch(error=>{
        if (!signal.aborted) onError(error);
      }),immediate ? 0 : 65);
    }
    rail.addEventListener('input',()=>select(rail.valueAsNumber),{signal:lifetime.signal});
    return {
      select, readout,
      pins(edits) {
        pinButtons.clear();
        const fragment = document.createDocumentFragment();
        for (const index of [...new Set(edits.map(edit=>edit.frameIndex))].sort((a,b)=>a-b)) {
          const pin=document.createElement('button');
          pin.type = 'button';
          const label = 'Edit at ' + clock(times[index]) + ', frame ' + (index+1);
          pin.title = label;
          pin.setAttribute('aria-label',label);
          pin.setAttribute('aria-current',index === selectedIndex ? 'step' : 'false');
          pinButtons.set(index,pin);
          pin.addEventListener('click', () => { rail.focus({preventScroll:true}); select(index,true); });
          pin.style.left=100*index/last+'%';
          fragment.append(pin);
        }
        el('moment-pins').replaceChildren(fragment);
      },
      close() {
        clearTimeout(timer); request?.abort(); lifetime.abort();
        el('moment-pins').replaceChildren();
        thumbs.replaceChildren();
      }
    };
  };
})();
