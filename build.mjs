import { mkdir, readFile, writeFile } from 'node:fs/promises';

// Bundle the studio into a portable HTML file that also works from file://.
const root = new URL('./', import.meta.url);
const read = (name, encoding = 'utf8') => readFile(new URL(name, root), encoding);
let html = await read('index.html');
const css = await read('studio.css');
html = html.replace('<link rel="stylesheet" href="studio.css">', () => '<style>' + css + '</style>');
for (const match of [...html.matchAll(/^[ \t]*<script defer src="([^"]+)"><\/script>\r?\n/gm)]) {
  const script = await read(match[1]);
  html = html.replace(match[0], '');
  html = html.replace('</body>', () => '<script>\n' + script + '\n</script>\n</body>');
}
const portrait = await read('assets/portrait.jpg', null);
html = html.replace('content="assets/portrait.jpg"', () => 'content="data:image/jpeg;base64,' + portrait.toString('base64') + '"');
const credits = await read('assets/credits.txt');
html = html.replace('</html>', () => '<!-- Sample photograph credits\n' + credits + '\n-->\n</html>');
await mkdir(new URL('dist/', root), { recursive: true });
await writeFile(new URL('dist/index.html', root), html);
