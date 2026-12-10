const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {runInNewContext} = require('node:vm');

const railScript = readFileSync(join(__dirname,'../moments.js'),'utf8');

class Element extends EventTarget {
  constructor() {
    super();
    this.style = {};
    this.children = [];
    this.attributes = {};
  }
  replaceChildren(...children) { this.children = children; }
  append(child) { this.children.push(child); }
  replaceWith() {}
  setAttribute(key,value) { this.attributes[key] = value; }
  focus() {}
  getContext() { return {drawImage() {}}; }
}

function setup() {
  const document = {
    nodes:new Map(),
    getElementById(id) {
      if (!this.nodes.has(id)) this.nodes.set(id,new Element());
      return this.nodes.get(id);
    },
    createElement:() => new Element(),
    createDocumentFragment:() => new Element()
  };
  const window = {};
  runInNewContext(railScript,{document,window,AbortController,setTimeout,clearTimeout});
  return {open:window.ClownMoments, node:id=>document.getElementById(id)};
}

test('saved pins use the original uneven frame delays and return to the exact frame', async () => {
  const {open,node} = setup(), frame = {width:20,height:15};
  const clip = {frameCount:4,delays:[60,340,150,50],fitFrameIndex:0,fitPoster:frame,
    async *frames(signal,indices) {
      for (const index of indices) { signal.throwIfAborted(); yield {canvas:frame,index}; }
    }};
  let complete;
  const picked = new Promise(resolve=>{complete=resolve;});
  const rail = open(clip,0,(index)=>complete(index),()=>{},assert.fail);
  try {
    rail.pins([{frameIndex:2},{frameIndex:2},{frameIndex:3}]);
    const pins = node('moment-pins').children[0].children;
    assert.equal(pins.length,2);
    assert.equal(pins[0].attributes['aria-label'],'Edit at 0:00.4, frame 3');
    pins[0].dispatchEvent(new Event('click'));
    assert.equal(await picked,2);
    assert.equal(pins[0].attributes['aria-current'],'step');
    rail.readout(3);
    assert.equal(pins[0].attributes['aria-current'],'false');
    assert.equal(pins[1].attributes['aria-current'],'step');
    rail.readout(2);
    assert.equal(node('moment-time').value,'0:00.4 / 0:00.6');
    assert.equal(node('moment-position').attributes['aria-valuetext'],'0:00.4, frame 3');
  } finally { rail.close(); }
});

test('a superseded seek or closed modal cannot paint over the selected moment', async () => {
  const {open} = setup(), frame = {width:16,height:12}, shown = [];
  let firstStarted,release;
  const started = new Promise(resolve=>{firstStarted=resolve;});
  const blocked = new Promise(resolve=>{release=resolve;});
  const clip = {frameCount:4,delays:[100,100,100,100],fitFrameIndex:0,fitPoster:frame,
    async *frames(signal,indices) {
      if (indices.length === 1 && indices[0] === 1) { firstStarted(); await blocked; }
      for (const index of indices) { signal.throwIfAborted(); yield {canvas:frame,index}; }
    }};
  let complete;
  const selected = new Promise(resolve=>{complete=resolve;});
  const rail = open(clip,0,index=>{shown.push(index); complete();},()=>{},assert.fail);
  rail.select(1,true);
  await started;
  rail.select(2,true);
  release();
  await selected;
  rail.select(3);
  rail.close();
  await new Promise(resolve=>setTimeout(resolve,80));
  assert.deepEqual(shown,[2]);
});
