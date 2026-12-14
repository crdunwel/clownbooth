// Optional browser review of a local GIF. The offline app performs the same
// automatic fit, tracking, paint and download as a regular upload.
const {createHash} = require('node:crypto');
const {mkdir, readFile, writeFile} = require('node:fs/promises');
const {basename, join, resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const cartoon = require('./check-cartoon-gif.cjs');
const profile = require('./check-profile-gif.cjs');

function installTrace() {
  // The GIF renderer is lazy-loaded after the file input changes.
  Object.defineProperty(window, 'ClownGifRender', {configurable:true, set(renderer) {
    Object.defineProperty(window, 'ClownGifRender', {configurable:true, writable:true, value:renderer});
    const encode = renderer.encode;
    renderer.encode = async (source, options) => {
      const originalFrames = source.frames, originalDraw = ClownPaint.draw;
      const indexes = new WeakMap();
      let timeMs = 0;
      const frames = source.delays.map((delayMs, index) => {
        const frame = {index, timeMs, delayMs, faces:[]};
        timeMs += delayMs;
        return frame;
      });
      source.frames = async function* (...args) {
        for await (const frame of originalFrames(...args)) {
          indexes.set(frame.canvas, frame.index);
          yield frame;
        }
      };
      ClownPaint.draw = function (ctx, anchors, look, intensity, sizes, geometry, image) {
        const index = indexes.get(image);
        if (index !== undefined) {
          const profile = sizes.profile ?? geometry?.profile ?? false;
          const opacity = {};
          for (const name of ['leftEye','rightEye','nose','mouth']) {
            opacity[name] = sizes.hiddenFeatures?.[name] ? 0 :
              sizes[name+'Opacity'] ?? geometry?.[name+'Opacity'] ?? (profile ? 0 : 1);
          }
          frames[index].faces.push({look, intensity, anchors:structuredClone(anchors), opacity,
            profile:Boolean(profile), inkLips:Boolean(sizes.inkLips ?? geometry?.inkLips),
            inkEyes:Boolean(sizes.inkEyes ?? geometry?.inkEyes)});
        }
        return originalDraw.apply(this, arguments);
      };
      try {
        const blob = await encode(source, options);
        window.gifReview = {workingWidth:source.width, workingHeight:source.height,
          repeat:source.repeat, printWidth:options.frame.width, printHeight:options.frame.height,
          photoRect:options.photoRect, frames};
        return blob;
      } finally {
        source.frames = originalFrames;
        ClownPaint.draw = originalDraw;
      }
    };
  }});
}

// Decode the actual downloaded file alongside the original. Contact sheets use
// the unframed image area so both sides have exactly the same scale.
async function prepareSheets() {
  const files = document.getElementById('review-files').files;
  const decode = async file => {
    const decoder = new ImageDecoder({type:'image/gif', data:await file.arrayBuffer()});
    await decoder.tracks.ready;
    return decoder;
  };
  const [source, output] = await Promise.all(Array.from(files, decode));
  const report = window.gifReview;
  for (const decoder of [source, output]) {
    if (decoder.tracks.selectedTrack.frameCount !== report.frames.length) {
      throw Error('Decoded GIF length differs from the traced frame count.');
    }
  }
  if (source.tracks.selectedTrack.repetitionCount !== output.tracks.selectedTrack.repetitionCount) {
    throw Error('Export changed the GIF loop count.');
  }
  const groups = [];
  const columns = 2, rows = 3, perSheet = columns*rows, gap = 12;
  const scale = Math.min(256/report.workingWidth, 300/report.workingHeight);
  const w = Math.max(1, Math.round(report.workingWidth*scale));
  const h = Math.max(1, Math.round(report.workingHeight*scale));
  const cellWidth = Math.max(w*2+4, 200), cellHeight = h+45;
  for (let start = 0; start < report.frames.length; start += perSheet) {
    const canvas = document.createElement('canvas');
    const count = Math.min(perSheet, report.frames.length-start);
    canvas.width = gap + columns*(cellWidth+gap);
    canvas.height = gap + Math.ceil(count/columns)*(cellHeight+gap);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fbf6ec';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    for (let slot=0; slot<count; slot++) {
      const index = start+slot, frame = report.frames[index];
      const x = gap + (slot%columns)*(cellWidth+gap), y = gap + Math.floor(slot/columns)*(cellHeight+gap);
      ctx.fillStyle='#26241f';
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText('Frame '+(index+1)+'  ·  '+(frame.timeMs/1000).toFixed(2)+' s  ·  '+frame.faces.length+' paint '+(frame.faces.length===1?'call':'calls'),x,y+15);
      ctx.font = '12px sans-serif';
      ctx.fillText('Source',x,y+34); ctx.fillText('Painted',x+w+4,y+34);
      const [{image:left},{image:right}] = await Promise.all([source, output].map(decoder=>decoder.decode({frameIndex:index})));
      try {
        if (left.duration !== right.duration) throw Error('Export changed the delay on frame '+(index+1));
        window.inspectReviewFrame?.(frame,right,report,left);
        ctx.drawImage(left,x,y+42,w,h);
        const rect = report.photoRect, sx = right.displayWidth/report.printWidth, sy = right.displayHeight/report.printHeight;
        ctx.drawImage(right, Math.round(rect.x*sx),Math.round(rect.y*sy),
          Math.round((rect.x+rect.width)*sx)-Math.round(rect.x*sx),
          Math.round((rect.y+rect.height)*sy)-Math.round(rect.y*sy), x+w+4,y+42,w,h);
      } finally {
        left.close(); right.close();
      }
    }
    const name = 'frames-'+String(start+1).padStart(3,'0')+'-'+String(start+count).padStart(3,'0')+'.jpg';
    await window.saveReviewSheet(name, canvas.toDataURL('image/jpeg',.93).split(',')[1]);
    groups.push(name);
  }
  const decodedOutputFrames = output.tracks.selectedTrack.frameCount;
  source.close(); output.close();
  return {decodedOutputFrames, contactSheets:groups};
}

async function main() {
  const mode = process.argv[4] ?? 'auto';
  if (process.argv.length < 4 || process.argv.length > 5 || !['auto','single','group'].includes(mode)) {
    throw Error('Usage: node tests/evaluate-gif.cjs <animated.gif> <output-directory> [auto|single|group]');
  }
  const input = resolve(process.argv[2]), directory = resolve(process.argv[3]);
  const painted = join(directory,'painted.gif');
  if (input === painted) throw Error('Choose an output directory separate from the input GIF.');
  const inputBytes = await readFile(input);
  const sha = bytes => createHash('sha256').update(bytes).digest('hex');
  const inputSha256 = sha(inputBytes);
  if (!/^GIF8[79]a$/.test(inputBytes.toString('ascii',0,6))) throw Error('Choose an animated GIF.');
  await mkdir(directory,{recursive:true});
  const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({offline:true, acceptDownloads:true});
    const offline = resolve(__dirname,'../offline/clown-booth.html');
    await page.addInitScript(installTrace);
    if (inputSha256 === cartoon.inputSha256) await page.addInitScript(cartoon.installPixelCheck);
    if (inputSha256 === profile.inputSha256) await page.addInitScript(profile.installPixelCheck, profile.nearPupils);
    await page.goto(pathToFileURL(offline).href);
    const started = Date.now();
    await page.locator('#file').setInputFiles(input);
    const ready = () => page.waitForFunction(()=>window.gifReview && !document.getElementById('save').disabled, null, {timeout:300_000});
    await ready();
    if (mode !== 'auto') {
      const actions=page.locator('#preview-actions');
      const toggle=page.locator('#toggle-group');
      await actions.click();
      const clicks=(await toggle.getAttribute('aria-checked') === String(mode==='group')) ? 2 : 1;
      for (let i=0;i<clicks;i++) {
        await page.evaluate(()=>{ window.gifReview=null; });
        await toggle.click();
        await ready();
        if (i+1<clicks) await actions.click();
      }
    }
    const processingMs = Date.now() - started;
    const download = page.waitForEvent('download');
    await page.locator('#save').click();
    await (await download).saveAs(painted);
    await page.evaluate(()=>{
      const picker=document.createElement('input');
      picker.id='review-files'; picker.type='file'; picker.multiple=true; picker.hidden=true;
      document.body.append(picker);
    });
    await page.locator('#review-files').setInputFiles([input, painted]);
    await page.exposeFunction('saveReviewSheet', (name,base64)=>writeFile(join(directory,name),Buffer.from(base64,'base64')));
    const sheets = await page.evaluate(prepareSheets);
    const report = await page.evaluate(()=>window.gifReview);
    const results = {input:basename(input), mode, inputSha256, buildSha256:sha(await readFile(offline)),
      outputSha256:sha(await readFile(painted)), browser:browser.version(), processingMs, ...sheets, ...report};
    await writeFile(join(directory,'frames.json'), JSON.stringify(results,null,2)+'\n');
    const counts = {};
    for (const frame of report.frames) counts[frame.faces.length]=(counts[frame.faces.length]||0)+1;
    console.log(JSON.stringify({directory, frames:report.frames.length, framesByPaintCalls:counts,
      contactSheets:sheets.contactSheets.length, processingMs},null,2));
  } finally {
    await browser.close();
  }
}

main().catch(error=>{console.error(error); process.exitCode=1});
