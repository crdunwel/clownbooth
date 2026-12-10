import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, extname, join, parse } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transform } from 'esbuild';

const root = fileURLToPath(new URL('.', import.meta.url));
const read = (path, encoding) => readFile(join(root, path), encoding);
const source = await read('index.html', 'utf8');
const webFiles = new Map();
const bodyArtEnabled = /<body\b[^>]*\bdata-body-art="on"/.test(source);
const bodyArtAssets = new Set(['assets/effects/body-art.js', 'assets/vision/pose_landmarker_lite.task']);

function versioned(path, contents) {
  const hash = createHash('sha256').update(contents).digest('hex').slice(0, 12);
  const { dir, name, ext } = parse(path);
  return (dir ? dir + '/' : '') + name + '.' + hash + ext;
}

const scriptTags = [...source.matchAll(/<script defer src="([^"]+)"><\/script>/g)];
const styleTags = [...source.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)];

async function minify(tags, loader) {
  if (!tags.length) throw new Error('Missing ' + loader + ' entry in index.html');
  const parts = await Promise.all(tags.map(match => read(match[1], 'utf8')));
  const result = await transform(parts.join(loader === 'js' ? '\n;\n' : '\n'), {
    loader, target: ['es2022', 'safari16.4'], minify: true, legalComments: 'inline',
  });
  return result.code;
}

const [js, css] = await Promise.all([minify(scriptTags, 'js'), minify(styleTags, 'css')]);
const jsPath = versioned('assets/studio.js', js);
const cssPath = versioned('assets/studio.css', css);
webFiles.set(jsPath, js);
webFiles.set(cssPath, css);

function putBundle(html, tags, replacement) {
  for (const [i, match] of tags.entries()) {
    html = html.replace(match[0], () => i === 0 ? replacement : '');
  }
  return html;
}

const resourceTypes = {
  '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.js': 'text/javascript',
};

// Only rewrite actual page resources. Sharing links, JSON-LD, canonical URLs
// and social image metadata retain their public addresses in both editions.
function mapResources(html, rewrite) {
  return html.replace(/<(?:img|link|meta)\b[^>]*>/gi, tag => {
    const ref = tag.match(/\s(?:src|href|content)="([^"]+)"/);
    if (!ref || !resourceTypes[extname(ref[1])] || /^(?:[a-z]+:|\/|#)/i.test(ref[1])) return tag;
    if (tag.startsWith('<meta') && !/name="(?:sample-portrait|landmark-detector)"/.test(tag)) return tag;
    return tag.replace(ref[1], () => rewrite(ref[1]));
  });
}

const socialImage = 'assets/social-preview.jpg';
const paths = new Set();
mapResources(source, path => { paths.add(path); return path; });
const resources = new Map(await Promise.all([...paths].map(async path => {
  const bytes = await read(path);
  // Icons and the shared link card have public addresses outside the editor.
  const url = path.startsWith('assets/') && path !== socialImage ? versioned(path, bytes) : path;
  webFiles.set(url, bytes);
  return [path, { url, data: 'data:' + resourceTypes[extname(path)] + ';base64,' + bytes.toString('base64') }];
})));

// Optional inference engines have independent downloads and must never be
// preloaded with the studio. Both editions resolve the same logical paths.
const assetMapTag = '<script id="asset-map" type="application/json">{}</script>';
const lazyTypes = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json' };
const webAssets = {}, offlineAssets = {};
const embeddedAssets = [], modelNotices = [];

async function addModelDirectory(dir) {
  for (const entry of (await readdir(join(root, dir), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const path = dir + '/' + entry.name;
    if (!bodyArtEnabled && bodyArtAssets.has(path)) continue;
    if (entry.isDirectory()) { await addModelDirectory(path); continue; }
    let bytes = await read(path);
    if ((dir === 'assets/yunet' && entry.name.endsWith('.js')) ||
        (dir === 'assets/effects' && ['gif-source.js', 'gif-render.js', 'video-source.js', 'body-art.js', 'mp4-export.js'].includes(entry.name))) {
      const result = await transform(bytes, { loader: 'js', target: ['es2022', 'safari16.4'], minify: true });
      bytes = Buffer.from(result.code);
    }
    if (/\.(txt|md)$/i.test(path) || /\/LICENSE[^/]*$/.test(path)) {
      webFiles.set(path, bytes);
      modelNotices.push(bytes.toString());
      continue;
    }
    const url = versioned(path, bytes);
    webFiles.set(url, bytes);
    webAssets[path] = url;
    const id = 'model-file-' + embeddedAssets.length;
    offlineAssets[path] = '#' + id;
    const mime = lazyTypes[extname(path)] || 'application/octet-stream';
    embeddedAssets.push('<script type="application/octet-stream" id="' + id + '" data-mime="' + mime + '">' + bytes.toString('base64') + '</script>');
  }
}
for (const dir of ['assets/vision', 'assets/effects', 'assets/yunet']) await addModelDirectory(dir);

function withManifest(html, assets) {
  if (!html.includes(assetMapTag)) throw new Error('Missing deferred asset manifest');
  return html.replace(assetMapTag, () => assetMapTag.replace('{}', JSON.stringify(assets)));
}

let web = withManifest(mapResources(source, path => resources.get(path).url), webAssets);
web = putBundle(web, styleTags, '<link rel="stylesheet" href="' + cssPath + '">');
web = putBundle(web, scriptTags, '<script defer src="' + jsPath + '"></script>');
webFiles.set('index.html', web);

const icons = (await readdir(root)).filter(name => /^(?:favicon|apple-touch-icon)[\w-]*\.(?:ico|png|svg)$/.test(name));
const detectorNotice = 'assets/detector/THIRD-PARTY.txt';
const publicPaths = ['robots.txt', 'sitemap.xml', socialImage, 'assets/credits.txt', detectorNotice, ...icons];
await Promise.all(publicPaths.filter(path => !webFiles.has(path)).map(async path => webFiles.set(path, await read(path))));

// Inline all runtime resources in the portable edition. Preloads are useful
// over HTTP but would duplicate the embedded image data inside this file.
let offline = source.replace(/<link\b(?=[^>]*\brel="preload")[^>]*>/gi, '');
offline = mapResources(offline, path => resources.get(path).data);
offline = putBundle(offline, styleTags, '<style>' + css + '</style>');
offline = putBundle(offline, scriptTags, '');
offline = withManifest(offline, offlineAssets);
offline = offline.replace('</body>', () => embeddedAssets.join('\n') + '\n<script>' + js + '</script>\n</body>');
offline = offline.replace('</html>', () => '<!-- Sample photograph credits\n' + webFiles.get('assets/credits.txt').toString() + '\n-->\n</html>');

// Make the detector's redistribution notices available with the offline copy.
const notices = [webFiles.get(detectorNotice).toString(), ...modelNotices].join('\n\n').replaceAll('&', '&amp;').replaceAll('<', '&lt;');
offline = offline.replace('</body>', () => '<template id="detector-notices"><pre>' + notices + '</pre></template>\n</body>');

const dist = join(root, 'dist');
await rm(dist, { recursive: true, force: true });
await Promise.all([...webFiles].map(async ([path, contents]) => {
  const file = join(dist, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, contents);
}));
await mkdir(join(root, 'offline'), { recursive: true });
await writeFile(join(root, 'offline/clown-booth.html'), offline);
console.log('Built dist/index.html and offline/clown-booth.html');
