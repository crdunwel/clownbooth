const test = require('node:test');
const assert = require('node:assert/strict');
const {readFile} = require('node:fs/promises');
const path = require('node:path');
const vm = require('node:vm');

test('the shipped worker reads its packed model and leaves a blank frame clear', async () => {
  const assets = path.join(__dirname, '../assets/yunet');
  const [source, wasm, weights] = await Promise.all([
    readFile(path.join(assets, 'worker.js'), 'utf8'),
    readFile(path.join(assets, 'model.wasm')),
    readFile(path.join(assets, 'weights.bin')),
  ]);
  const replies = [];
  const self = {postMessage: message => replies.push(message)};
  vm.runInNewContext(source, {self});
  const init = {code: wasm, packed: Uint8Array.from(weights).buffer};
  await self.onmessage({data: init});
  assert.equal(replies.pop().ready, true);
  const pixels = new Uint8ClampedArray(640 * 640 * 4).fill(128);
  await self.onmessage({data: {pixels, scale: 1}});
  assert.equal(replies.pop().faces.length, 0);
});
