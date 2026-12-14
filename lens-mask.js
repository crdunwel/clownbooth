(() => {
  'use strict';

  const step = .042;
  const columns = 25, rows = 33;
  const centerColumn = 12, centerRow = 14;
  const luminance = pixel => pixel ? .21*pixel[0]+.72*pixel[1]+.07*pixel[2] : NaN;

  function lensBands(sample, eye) {
    const cheeks = [];
    for (const x of [-.16,0,.16]) for (const y of [.48,.62,.76]) {
      const light = luminance(sample(eye,x,y));
      if (Number.isFinite(light)) cheeks.push(light);
    }
    if (cheeks.length<7) return null;
    const skin = cheeks.sort((a,b)=>a-b)[Math.floor(cheeks.length*.7)];
    if (skin<59) return null;
    const threshold = Math.min(76,skin*.52);
    const dark = Array.from({length:rows}, (_,row)=>Array.from({length:columns},(_,col)=>
      luminance(sample(eye,(col-centerColumn)*step,(row-centerRow)*step)) < threshold));

    // A dark iris and a thin glasses frame are both narrower than an opaque
    // lens. Require a broad dark region extending past the pupil vertically.
    const strongRow = offset=>dark[centerRow+offset].slice(8,17).filter(Boolean).length>=7;
    if (![-2,-1,0,1,2,5].every(strongRow) || ![6,7,8].some(strongRow)) return null;
    const first = dark[centerRow].findIndex((value,i)=>value && i>=8 && i<17);
    const queue = [[centerRow,first]], bands = [];
    dark[centerRow][first] = false;
    for (let i=0;i<queue.length;i++) {
      const [y,x] = queue[i];
      const band = bands[y] ??= [x,x];
      band[0] = Math.min(x,band[0]);
      band[1] = Math.max(x,band[1]);
      for (const [ny,nx] of [[y,x+1],[y,x-1],[y+1,x],[y-1,x]]) {
        if (!dark[ny]?.[nx]) continue;
        dark[ny][nx] = false;
        queue.push([ny,nx]);
      }
    }
    if (!bands[centerRow+6] || (bands[centerRow][1]-bands[centerRow][0]<10)) return null;
    return bands;
  }

  function detect(anchors, readPixel) {
    const {leftEye,rightEye} = anchors;
    const dx = rightEye.x-leftEye.x, dy = rightEye.y-leftEye.y;
    if (Math.hypot(dx,dy)<14) return [];
    const point = (eye,x,y)=>({x:eye.x+dx*x-dy*y,y:eye.y+dy*x+dx*y});
    const sample = (eye,x,y)=>{
      const p = point(eye,x,y);
      return readPixel(p.x,p.y);
    };
    const lenses = [leftEye,rightEye].map(eye=>lensBands(sample,eye));
    if (!lenses.every(Boolean)) return [];
    return lenses.map((bands,i)=>{
      const eye = i ? rightEye : leftEye;
      const makeBorder = side=>bands.flatMap((band,row)=>{
        const offset = side ? .65 : -.65;
        return [point(eye,(band[side]-centerColumn+offset)*step,(row-centerRow)*step)];
      });
      return makeBorder(0).concat(makeBorder(1).reverse());
    });
  }

  window.ClownLensMask = {detect};
})();
