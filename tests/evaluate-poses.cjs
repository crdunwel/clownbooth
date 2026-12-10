// Optional browser evaluation. Supply an extracted Pointing'04 directory and a
// local Playwright install. The ordinary test suite needs neither dependency.
const {readdirSync, readFileSync} = require('node:fs');
const {join, resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {parseArgs} = require('node:util');

async function main() {
  const {values, positionals} = parseArgs({
    allowPositionals:true, options:{tilted:{type:'boolean'},compound:{type:'boolean'},yunet:{type:'boolean'}}
  });
  if (positionals.length !== 1) throw Error('Pass the path to the extracted Head Pose Image Database.');
  if (values.tilted && values.compound) throw Error('Choose either --tilted or --compound.');
  const [directory] = positionals;
  const pitchDegrees = values.compound ? 30 : values.tilted ? 15 : 0;
  const pans = pitchDegrees ? [75,90] : [0,30,60,75,90];
  const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const browser = await chromium.launch();
  const page = await browser.newPage();
  try {
    const url = pathToFileURL(resolve(__dirname, '../offline/clown-booth.html'));
    if (values.yunet) url.searchParams.set('yunet','1');
    await page.goto(url.href);
    console.log('file,pan,tilt,located,faces,profile_inside');
    for (const person of readdirSync(directory).sort().filter(name => /^Person\d\d$/.test(name))) {
      for (const name of readdirSync(join(directory,person)).sort()) {
        const sample = /^person\d\d2\d\d([+-]\d+)([+-]\d+)\.jpg$/.exec(name);
        if (!sample) continue;
        const tilt = Number(sample[1]), pan = Number(sample[2]);
        const pitch = Number(person.slice(-2)) % 2 ? pitchDegrees : -pitchDegrees;
        if (tilt !== pitch || !pans.includes(Math.abs(pan))) continue;
        const file = join(directory,person,name);
        const bytes = readFileSync(file).toString('base64');
        const box = readFileSync(file.replace(/\.jpg$/,'.txt'),'utf8').split(/\r?\n/).slice(3,7).map(Number);
        const faces = await page.evaluate(async ({bytes,box}) => {
          const image = new Image();
          image.src = 'data:image/jpeg;base64,' + bytes;
          await image.decode();
          const canvas = document.createElement('canvas');
          canvas.width = image.width;
          canvas.height = image.height;
          canvas.getContext('2d').drawImage(image,0,0);
          const result = await window.ClownPhoto.fit(canvas,false,new AbortController().signal);
          const [cx,cy,w,h] = box;
          return (result.faces || []).map(face => {
            const points = Object.values(face.anchors);
            const x = points.reduce((sum,p) => sum + p.x/points.length,0);
            const y = points.reduce((sum,p) => sum + p.y/points.length,0);
            return {inside:Math.abs(x-cx) <= w/2 && Math.abs(y-cy) <= h/2,profile:Boolean(face.profile)};
          });
        }, {bytes,box});
        console.log([name,pan,tilt,Number(faces.some(f=>f.inside)),faces.length,Number(faces.some(f=>f.inside && f.profile))].join(','));
      }
    }
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
