(() => {
  'use strict';

  // The website uses versioned, same-origin URLs. The portable build keeps
  // optional model bytes inert until the feature that needs them is opened.
  const manifest = JSON.parse(document.getElementById('asset-map').textContent);
  const objectURLs = new Map();
  function url(path) {
    const asset = manifest[path] || path;
    if (!asset.startsWith('#')) return new URL(asset, document.baseURI).href;
    if (!objectURLs.has(path)) {
      const entry = document.getElementById(asset.slice(1));
      const encoded = entry.textContent;
      const chunks = [];
      for (let i = 0; i < encoded.length; i += 65536) {
        const raw = atob(encoded.slice(i, i + 65536));
        const bytes = new Uint8Array(raw.length);
        for (let j = 0; j < raw.length; j++) bytes[j] = raw.charCodeAt(j);
        chunks.push(bytes);
      }
      objectURLs.set(path, URL.createObjectURL(new Blob(chunks, { type: entry.dataset.mime })));
    }
    return objectURLs.get(path);
  }
  window.ClownAssets = { url };
})();
