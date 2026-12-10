(() => {
  'use strict';

  const invalid = () => new Error('That GIF could not be read. Try opening another GIF.');
  const maxDurationMs = 20_000;
  const maxFrames = 600;
  const maxPatchPixels = 250_000_000;
  const previewEdge = 640;
  const cacheBytes = 8 * 1024 * 1024;

  function checkSize(width, height) {
    if (!width || !height) throw invalid();
    if (width > 4096 || height > 4096 || width * height > 6_000_000) {
      throw new Error('That GIF is too large to edit on this device. Try a smaller version.');
    }
  }

  function parse(file, bytes) {
    let position = 0;
    function take(length) {
      if (position + length > bytes.length) throw invalid();
      const start = position;
      position += length;
      return bytes.subarray(start, position);
    }
    const byte = () => take(1)[0];
    const word = () => { const pair = take(2); return pair[0] | pair[1] << 8; };
    const table = flags => flags & 0x80 ? take(3 * (2 << (flags & 7))) : null;
    function skipBlocks() {
      let length;
      while ((length = byte()) !== 0) take(length);
    }

    if (!/^GIF8[79]a$/.test(String.fromCharCode(...take(6)))) throw invalid();
    const width = word(), height = word();
    checkSize(width, height);
    const flags = byte();
    take(2); // Background index and pixel aspect ratio.
    const globalTable = table(flags);
    const list = [];
    let repeat = -1, decodedPixels = 0;
    const defaults = { delay: 0, disposal: 0, transparent: null };
    let control = defaults;

    while (true) {
      const type = byte();
      if (type === 0x3b) break;
      if (type === 0x21) {
        const label = byte();
        if (label === 0xf9) {
          if (byte() !== 4) throw invalid();
          const packed = byte(), delay = word() * 10, index = byte();
          control = { delay, disposal: packed >> 2 & 7, transparent: packed & 1 ? index : null };
          if (byte() !== 0) throw invalid();
        } else if (label === 0xff) {
          const name = String.fromCharCode(...take(byte()));
          const first = take(byte());
          if (first.length) {
            if ((name === 'NETSCAPE2.0' || name === 'ANIMEXTS1.0') && first.length >= 3 && first[0] === 1) {
              repeat = first[1] | first[2] << 8;
            }
            skipBlocks();
          }
        } else {
          skipBlocks();
          if (label === 0x01) control = defaults; // Plain text consumes its graphics control extension.
        }
        continue;
      }
      if (type !== 0x2c) throw invalid();
      const left = word(), top = word(), w = word(), h = word(), flags = byte();
      checkSize(w, h);
      decodedPixels += w * h;
      if (list.length >= maxFrames || decodedPixels > maxPatchPixels) {
        throw new Error('That GIF has too many frames or pixels to edit on this device. Try a shorter or smaller GIF.');
      }
      const palette = table(flags) || globalTable;
      if (!palette) throw invalid();

      // Give the native GIF decoder a standalone image at the patch's own size.
      // The original LZW stream and interlace flag work unchanged with its palette.
      const dataStart = position;
      const lzwSize = byte();
      if (lzwSize < 2 || lzwSize > 8) throw invalid();
      skipBlocks();
      const header = Uint8Array.of(
        71, 73, 70, 56, 57, 97, w & 255, w >> 8, h & 255, h >> 8,
        0x80 | (Math.log2(palette.length / 3) - 1), 0, 0
      );
      const descriptor = Uint8Array.of(
        0x21, 0xf9, 4, control.transparent === null ? 0 : 1, 0, 0, control.transparent ?? 0, 0,
        0x2c, 0, 0, 0, 0, w & 255, w >> 8, h & 255, h >> 8, flags & 0x40
      );
      const patch = new Blob([
        header, palette, descriptor, file.slice(dataStart, position), Uint8Array.of(0x3b),
      ], { type: 'image/gif' });
      list.push({ left, top, width: w, height: h, patch, ...control });
      control = defaults;
    }
    if (!list.length) throw invalid();
    return { width, height, repeat, list };
  }

  function canvas(width, height) {
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    return c;
  }

  function copy(source) {
    const result = canvas(source.width, source.height);
    result.getContext('2d').drawImage(source, 0, 0);
    return result;
  }

  async function drawPatch(context, frame) {
    const image = new Image();
    const url = URL.createObjectURL(frame.patch);
    try {
      image.src = url;
      await image.decode();
      context.drawImage(image, frame.left, frame.top);
    } catch {
      throw invalid();
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function readGifSource(file, signal) {
    if (file.size > 40 * 1024 * 1024) throw new Error('Choose a GIF under 40 MB to edit on this device.');
    const source = parse(file, new Uint8Array(await file.arrayBuffer()));
    const scale = Math.min(1, previewEdge / Math.max(source.width, source.height));
    const width = Math.max(1, Math.round(source.width * scale));
    const height = Math.max(1, Math.round(source.height * scale));
    const frameCount = source.list.length;
    const delays = source.list.map(f => f.delay);
    // Count a single pass regardless of how many times the GIF loops.
    if (frameCount > 1 && delays.reduce((total, delay) => total + delay, 0) > maxDurationMs) {
      throw new Error('Choose a GIF that’s 20 seconds or shorter.');
    }
    const cache = width * height * 4 * frameCount <= cacheBytes ? [] : null;

    // For larger animations keep a few full-resolution compositor checkpoints
    // within the same budget. Scrubbing then only decodes the intervening GIF
    // patches. A checkpoint contains the canvas after the preceding disposal.
    const maxCheckpoints = Math.floor(cacheBytes/(source.width*source.height*4));
    const stride = !cache && maxCheckpoints ? Math.ceil(frameCount/(maxCheckpoints+1)) : Infinity;
    const checkpoints = new Map();

    // Each iterator owns its compositor so a cancelled preview and a new export
    // can overlap. Only completed composite frames can enter the shared cache.
    async function* frames(signal, indices) {
      const wanted = indices && new Set(indices);
      const last = wanted ? Math.min(frameCount - 1, Math.max(-1, ...wanted)) : frameCount - 1;
      if (cache?.length === frameCount) {
        for (let index = 0; index <= last; index++) {
          signal?.throwIfAborted();
          if (!wanted || wanted.has(index)) yield { canvas: cache[index], delay: delays[index], index };
        }
        return;
      }
      const composite = canvas(source.width, source.height);
      const ctx = composite.getContext('2d');
      const output = scale < 1 ? canvas(width, height) : composite;
      const scaled = output === composite ? null : output.getContext('2d');
      if (scaled) scaled.globalCompositeOperation = 'copy';
      let start = 0;
      if (wanted?.size && checkpoints.size) {
        const first = Math.min(...wanted);
        for (const index of checkpoints.keys()) if (index <= first && index > start) start = index;
        if (start) ctx.drawImage(checkpoints.get(start),0,0);
      }
      let saved;
      try {
        for (let index = start; index <= last; index++) {
          signal?.throwIfAborted();
          const frame = source.list[index];
          if (frame.disposal === 3) {
            // Save just the rectangle that this frame is about to change.
            saved ??= canvas(1, 1);
            saved.width = frame.width;
            saved.height = frame.height;
            saved.getContext('2d').drawImage(composite, -frame.left, -frame.top);
          }
          await drawPatch(ctx, frame);
          signal?.throwIfAborted();
          if (cache || !wanted || wanted.has(index)) {
            if (scaled) scaled.drawImage(composite, 0, 0, width, height);
            const image = cache ? (cache[index] ??= copy(output)) : output;
            if (!wanted || wanted.has(index)) yield { canvas: image, delay: frame.delay, index };
          }

          if (frame.disposal === 2 || frame.disposal === 3) {
            // Browsers restore disposed GIF rectangles to transparent pixels.
            ctx.clearRect(frame.left, frame.top, frame.width, frame.height);
            if (frame.disposal === 3) ctx.drawImage(saved, frame.left, frame.top);
          }
          const next = index + 1;
          if (next < frameCount && next % stride === 0 && !checkpoints.has(next)) checkpoints.set(next,copy(composite));
        }
      } finally {
        // Release large native canvas stores even if the iterator stops early.
        composite.width = 0;
        if (scaled) output.width = 0;
        if (saved) saved.width = 0;
      }
    }

    // Keep the placement reference independent of iterator and paint lifetimes.
    let poster;
    for await (const frame of frames(signal, [0])) { poster = copy(frame.canvas); break; }
    return { width, height, frameCount, delays, repeat: source.repeat, poster, frames };
  }

  window.ClownGifSource = { readGifSource };
})();
