// Only requested on a missed fit. The worker owns one bounded inference arena.
(() => {
  'use strict';
  const side=640;
  const url=name=>window.ClownAssets.url('assets/yunet/'+name);
  let service, canvas, tail=Promise.resolve(), retryAfter=0;

  async function assetBytes(name,signal) {
    // file: pages own their packaged Blob URLs. Read them in this context
    // and transfer the buffers so a worker with an opaque origin also works.
    const response=await fetch(url(name),{signal});
    if (!response.ok) throw Error('YuNet asset unavailable');
    return response.arrayBuffer();
  }

  function start() {
    if (service) return service;
    if (Date.now()<retryAfter) throw Error('YuNet is temporarily unavailable');
    service=(async()=>{
      const loading=new AbortController();
      const alarm=setTimeout(()=>loading.abort(),15000);
      let buffers;
      try {
        buffers=await Promise.all([assetBytes('model.wasm',loading.signal),assetBytes('weights.bin',loading.signal)]);
      } finally {
        clearTimeout(alarm);
        loading.abort();
      }
      const [code,packed]=buffers;
      const worker=new Worker(url('worker.js'));
      let request, watchdog;
      function fail(error) {
        clearTimeout(watchdog);
        worker.terminate();
        request?.reject(error);
        request=null;
        service=null;
        retryAfter=Date.now()+30000;
      }
      const send=(message,transfer=[])=>new Promise((resolve,reject)=>{
        request={resolve,reject};
        watchdog=setTimeout(()=>fail(Error('YuNet worker timed out')),8000);
        try { worker.postMessage(message,transfer); }
        catch (error) { fail(error); }
      });
      worker.onerror=()=>fail(Error('YuNet worker unavailable'));
      worker.onmessageerror=()=>fail(Error('YuNet worker response unavailable'));
      worker.onmessage=({data})=>{
        clearTimeout(watchdog);
        if (data.error) { fail(Error(data.error));return; }
        const finished=request;
        request=null;
        finished?.resolve(data);
      };
      await send({code,packed},[code,packed]);
      return {send};
    })().catch(error=>{
      service=null;
      retryAfter=Date.now()+30000;
      throw error;
    });
    return service;
  }

  function detect(source,signal,{groupTile=false,profileHints=false}={}) {
    const run=async()=>{
      signal?.throwIfAborted();
      const session=await start();
      signal?.throwIfAborted();
      const w=source.videoWidth || source.naturalWidth || source.width;
      const h=source.videoHeight || source.naturalHeight || source.height;
      if (!(w>0 && h>0)) return [];
      if (!canvas) {
        canvas=document.createElement('canvas');
        canvas.width=canvas.height=side;
      }
      const scale=side/Math.max(w,h);
      const ctx=canvas.getContext('2d',{willReadFrequently:true});
      ctx.clearRect(0,0,side,side);
      ctx.drawImage(source,0,0,w*scale,h*scale);
      const pixels=ctx.getImageData(0,0,side,side).data;
      const result=await session.send({pixels,scale,groupTile,profileHints},[pixels.buffer]);
      signal?.throwIfAborted();
      return result.faces;
    };
    const result=tail.then(run);
    tail=result.catch(()=>{});
    if (!signal) return result;
    return new Promise((resolve,reject)=>{
      const abort=()=>reject(signal.reason);
      if (signal.aborted) abort();
      else signal.addEventListener('abort',abort,{once:true});
      result.then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));
    });
  }
  window.ClownYuNet={detect};
})();
