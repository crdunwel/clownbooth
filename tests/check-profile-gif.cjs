// Manually marked pupil in the unpainted 220×257 GIF. The same near eye is
// visible throughout the turn. The far eye is clearly occluded on frames 14–21.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const inputSha256 = 'de57dd76fef57b18576a362074d84c917f5be7f8505c107c6c06a9d84cd3480f';
const nearPupils = [
  [158,104],[173,96],[178,93],[189,89],[188,90],[146,99],[127,97],[119,93],
  [112,89],[96,87],[79,83],[70,80],[64,78],[51,79],[50,79],[50,79],
  [60,80],[64,80],[75,78],[78,79],[78,86],[71,96],[72,103],[78,103],
  [85,97],[91,93],[98,91],[101,91],[132,112],[146,122],[151,126]
];

// Compare real decoded pixels. A draw call can have correct coordinates while
// a face mask clips away all of its eye paint.
function installPixelCheck(pupils) {
  const w=220,h=257;
  const ctx=new OffscreenCanvas(w,h).getContext('2d',{willReadFrequently:true});
  window.inspectReviewFrame=(frame,output,report,source)=>{
    const [x,y]=pupils[frame.index], r=report.photoRect;
    const sx=output.displayWidth/report.printWidth, sy=output.displayHeight/report.printHeight;
    ctx.drawImage(source,0,0,w,h);
    const original=ctx.getImageData(x-11,y-17,23,35).data;
    ctx.drawImage(output,r.x*sx,r.y*sy,r.width*sx,r.height*sy,0,0,w,h);
    const painted=ctx.getImageData(x-11,y-17,23,35).data;
    let count=0;
    for (let py=0;py<35;py++) for (let px=0;px<23;px++) {
      if (((px-11)/11)**2+((py-17)/17)**2>=1) continue;
      const k=4*(py*23+px);
      if (original[k+1]-original[k]<5 && painted[k+1]-painted[k]>18 && painted[k+2]-painted[k]>22) count++;
    }
    frame.nearEyePaintPixels=count;
  };
}

function check(report) {
  assert.equal(report.inputSha256,inputSha256,'Use the original unpainted profile GIF.');
  assert.equal(report.decodedOutputFrames,nearPupils.length);
  assert.equal(report.frames.length,nearPupils.length);
  for (const [index,frame] of report.frames.entries()) {
    const label='Frame '+(index+1);
    assert.equal(frame.faces.length,1,label+' must paint exactly one person');
    const face=frame.faces[0], eye=face.anchors.rightEye, [x,y]=nearPupils[index];
    assert.ok(Math.hypot(eye.x-x,eye.y-y)<11,label+' near-eye guide misses the pupil');
    assert.ok(frame.nearEyePaintPixels>=25,label+' too little visible Classic paint at the marked eye');
    if (index>=13 && index<=20) assert.ok(face.opacity.leftEye<=.25,label+' paints the occluded eye');
  }
  console.log('PASS 31-frame profile turn, including the visible eye in the decoded export ('+report.mode+')');
}

module.exports={inputSha256,nearPupils,installPixelCheck};
if (require.main===module) check(JSON.parse(readFileSync(process.argv[2],'utf8')));
