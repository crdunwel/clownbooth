// Convert the verified YuNet graph into signed 8-bit weights and a fixed SIMD program.
// Only this developer tool needs an ONNX parser and the AssemblyScript compiler.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile, mkdtemp, copyFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import proto from 'onnx-proto';

const here = dirname(fileURLToPath(import.meta.url));
const dest = join(here,'../../assets/yunet');
const bytes = await readFile(process.argv[2]);
const expected = '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4';
if (createHash('sha256').update(bytes).digest('hex') !== expected) throw Error('Expected the March 2023 OpenCV Zoo YuNet model.');
const graph = proto.onnx.ModelProto.decode(bytes).graph;
const constants = new Map(graph.initializer.map(t=>[t.name,t]));
const writers = new Map(graph.node.flatMap(node=>node.output.map(name=>[name,node])));
const consumers = new Map(graph.node.flatMap(node=>node.input.map(name=>[name,node])));

const inputWidth = 640;
const size4 = n => Math.ceil(n/4)*4;
const weights = [];
const blocks=[];
const layers = [];
const shape = new Map([['input',{width:inputWidth,channels:1}]]); // RGBA u8
const aliases = new Map();
function original(name) { return aliases.get(name) ?? name; }
function values(name) {
  const raw = constants.get(name).rawData;
  return new Float32Array(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength));
}
function push(values) {
  const index = weights.length;
  for (const value of values) weights.push(value);
  return index*4;
}
for (const node of graph.node) {
  let [input,second,third] = node.input;
  input = original(input);
  const output = node.output[0], s = shape.get(input);
  if (node.opType === 'Relu') { aliases.set(output,input); continue; }
  if (node.opType === 'Resize') { aliases.set(output,input); continue; }
  if (node.opType === 'Conv') {
    const [cout,cin,kh,kw]=constants.get(second).dims.map(Number), padded=size4(cout);
    const kernel = values(second), biases = values(third);
    const regular = cin > 1 || kh === 1;
    const params = new Float32Array(kh*kw*cin*padded);
    for (let oc=0;oc<cout;oc++) for(let ic=0;ic<cin;ic++) for(let y=0;y<kh;y++) for(let x=0;x<kw;x++) {
      params[((y*kw+x)*cin+ic)*padded+oc] = kernel[((oc*cin+ic)*kh+y)*kw+x];
    }
    const padBias = new Float32Array(padded);
    padBias.set(biases);
    const weight=push(params), bias=push(padBias);
    blocks.push({params,biases:padBias,channels:padded});
    const relu=consumers.get(output)?.opType === 'Relu';
    const first = input === 'input';
    const width = first ? s.width/2 : s.width;
    let op, args;
    if (first) { op='first'; args=[weight,bias,s.width]; }
    else if (regular) { op='pointwise'; args=[weight,bias,width*width,s.channels,padded]; }
    else { op='depthwise'; args=[weight,bias,width,padded,relu?1:0]; }
    layers.push({op,inputs:[input],output,args});
    shape.set(output,{width,channels:padded});
  } else if (node.opType === 'MaxPool') {
    layers.push({op:'maxpool',inputs:[input],output,args:[s.width,s.channels]});
    shape.set(output,{width:s.width/2,channels:s.channels});
  } else if (node.opType === 'Add') {
    layers.push({op:'upsampleAdd',inputs:[input,original(second)],output,args:[s.width,s.channels]});
    shape.set(output,s);
  } else if (!['Reshape','Sigmoid','Transpose'].includes(node.opType)) {
    throw Error('Unexpected operation '+node.opType);
  }
}

// The output heads are already in pixel-major order. The browser computes
// sigmoid only for the two confidence outputs before thresholding and NMS.
function rawOutput(name) {
  let writer=writers.get(name);
  while (['Reshape','Sigmoid','Transpose'].includes(writer.opType)) {
    name=writer.input[0];
    writer=writers.get(name);
  }
  return name;
}
const heads = graph.output.map(({name})=>({name,source:rawOutput(name)}));
const finalUse = new Map();
layers.forEach((layer,i)=>layer.inputs.forEach(id=>finalUse.set(id,i)));
heads.forEach(h=>finalUse.set(h.source,layers.length));
const parameterStart=65536; // The compiler's small static data occupies page 0.
let end=parameterStart+4*weights.length;
const available=[];
const address=new Map();
function allocate(id) {
  const {width,channels}=shape.get(id);
  const bytes=width*width*channels*4;
  let offset=end;
  const i=available.findIndex(block=>block.length>=bytes);
  if(i>=0) {
    const block=available[i];
    offset=block.offset;
    block.offset+=bytes; block.length-=bytes;
    if(!block.length) available.splice(i,1);
  } else end+=bytes;
  address.set(id,{offset,length:bytes});
  return offset;
}
function release(id) {
  available.push({...address.get(id)});
  available.sort((a,b)=>a.offset-b.offset);
  for(let i=available.length-1;i>0;i--) {
    const prior=available[i-1], next=available[i];
    if(prior.offset+prior.length===next.offset) { prior.length+=next.length;available.splice(i,1); }
  }
}
const input=allocate('input'), statements=[];
for (let i=0;i<layers.length;i++) {
  const {op,inputs,output,args}=layers[i], dst=allocate(output);
  const operands=[...inputs.map(id=>address.get(id).offset),dst,...args];
  if(['first','pointwise','depthwise'].includes(op)) {
    // Convert relative weight offsets (the two arguments after dst) to pointers.
    operands[2]+=parameterStart;operands[3]+=parameterStart;
  }
  statements.push('  '+op+'('+operands.join(',')+');');
  inputs.filter(id=>finalUse.get(id)===i).forEach(release);
}
const program = [
  "import { first, pointwise, depthwise, maxpool, upsampleAdd } from './kernels';",
  'export function input(): usize { return '+input+'; }',
  'export function weights(): usize { return '+parameterStart+'; }',
  'export function weightCount(): i32 { return '+weights.length+'; }',
  ...heads.map(h=>'export function '+h.name+'(): usize { return '+address.get(h.source).offset+'; }'),
  'export function run(): void {',...statements,'}'
].join('\n');

const tmp=await mkdtemp(join(tmpdir(),'yunet-build-'));
try {
  await writeFile(join(tmp,'graph.ts'),program);
  await copyFile(join(here,'kernels.ts'),join(tmp,'kernels.ts'));
  execFileSync(process.execPath,[
    join(here,'node_modules/assemblyscript/bin/asc.js'),join(tmp,'graph.ts'),
    '--outFile',join(dest,'model.wasm'),'--optimize','--noAssert','--runtime','stub','--enable','simd',
    '--initialMemory',String(Math.ceil(end/65536))
  ],{stdio:'inherit'});
} finally { await rm(tmp,{recursive:true,force:true}); }

// Every output channel has its own scale. Store the [-127,127] codes as
// unsigned bytes with zero point 127. Scales and biases use binary16.
function binary16(value) {
  const sign=value<0 ? 0x8000 : 0;
  const magnitude=Math.abs(value);
  if (magnitude===0) return sign;
  if (!Number.isFinite(value) || magnitude>65504) throw Error('Weight exceeds binary16');
  const exponent=Math.floor(Math.log2(magnitude));
  const units=magnitude/2**Math.max(-24,exponent-10);
  const floor=Math.floor(units);
  const rounded=units-floor===0.5 ? floor+(floor%2) : Math.round(units);
  const encoded=exponent < -14 ? rounded : (exponent+15)*1024+rounded-1024;
  return sign|encoded;
}

const packed=[];
for (const {params,biases,channels} of blocks) {
  const rows=params.length/channels;
  const header=Buffer.alloc(4);
  header.writeUInt16LE(rows);
  header[2]=channels;
  header[3]=8;
  const scales=Buffer.alloc(channels*2), offsets=Buffer.alloc(channels*2);
  const codes=Buffer.alloc(params.length);
  for (let c=0;c<channels;c++) {
    let peak=0;
    for (let r=0;r<rows;r++) peak=Math.max(peak,Math.abs(params[r*channels+c]));
    const scale=peak/127;
    scales.writeUInt16LE(binary16(scale),c*2);
    offsets.writeUInt16LE(binary16(biases[c]),c*2);
    for (let r=0;r<rows;r++) {
      const index=r*channels+c;
      codes[index]=scale>0 ? Math.round(params[index]/scale)+127 : 0;
    }
  }
  packed.push(header,scales,offsets,codes);
}
await writeFile(join(dest,'weights.bin'),Buffer.concat(packed));
console.log('Packed '+weights.length+' parameters; '+Math.ceil(end/65536)+' WebAssembly memory pages.');
