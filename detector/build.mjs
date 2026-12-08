import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const source = process.argv[2];
if (!source) throw new Error('Pass the directory containing the official BlazeFace v1 model.json and weight shard.');
const root = fileURLToPath(new URL('.', import.meta.url));
const output = new URL('../assets/detector/', import.meta.url);
async function verified(file, hash) {
  const bytes = await readFile(join(source, file));
  if (createHash('sha256').update(bytes).digest('hex') !== hash) throw new Error('Unexpected model file: ' + file);
  return bytes;
}
const graph = JSON.parse(await verified('model.json', '7b6bb6f35e5a7899232de51dda8bf514ef9664ca7ec58388c9fecc088c883b58'));
const weights = await verified('group1-shard1of1.bin', '60b481ab6c19352673cdb21e02e639f90883db1393ac52d07c7ea4e1e11cb2cd');
const files = {
  'blaze:graph': { loader: 'json', contents: JSON.stringify({ modelTopology: graph.modelTopology, weightSpecs: graph.weightsManifest[0].weights }) },
  'blaze:weights': { loader: 'binary', contents: weights },
};
const result = await build({
  absWorkingDir: root, entryPoints: ['landmarks.js'], bundle: true, minify: true,
  format: 'iife', platform: 'browser', target: ['es2022', 'safari16.4'],
  legalComments: 'external', outfile: 'out/landmarks.js', write: false, metafile: true,
  banner: { js: '/* BlazeFace and TensorFlow.js. License notices: assets/detector/THIRD-PARTY.txt */' },
  plugins: [{
    name: 'embedded-model',
    setup(build) {
      build.onResolve({ filter: /^blaze:/ }, ({ path }) => ({ path, namespace: 'model' }));
      build.onLoad({ filter: /.*/, namespace: 'model' }, ({ path }) => files[path]);
    },
  }],
});
await mkdir(output, { recursive: true });
const bundled = result.outputFiles.find(file => file.path.endsWith('/landmarks.js'));
await writeFile(new URL('landmarks.js', output), bundled.contents);
const legal = result.outputFiles.find(file => file.path.endsWith('.LEGAL.txt'));
const read = path => readFile(join(root, path), 'utf8');
const notices = await read('NOTICES.txt');
const apache = await read('node_modules/long/LICENSE');
const seedrandom = (await read('node_modules/seedrandom/seedrandom.js')).split('*/')[0].replace(/^\/\*\s*/, '');
const alea = (await read('node_modules/seedrandom/lib/alea.js')).split('(function')[0].replace(/^\/\/ ?/gm, '');
await writeFile(new URL('THIRD-PARTY.txt', output),
  [notices, apache, seedrandom, alea, legal?.text || ''].join('\n\n')
    .replaceAll('\r\n', '\n').replace(/[ \t]+$/gm, '').trimEnd() + '\n');
console.log('Bundled ' + bundled.contents.length + ' bytes');
console.log('Runtime source packages:', [...new Set(Object.keys(result.metafile.inputs)
  .filter(p => p.startsWith('node_modules/'))
  .map(p => p.split('/')[1].startsWith('@') ? p.split('/').slice(1, 3).join('/') : p.split('/')[1]))].sort().join(', '));
