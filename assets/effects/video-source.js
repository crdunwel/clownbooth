(() => {
  'use strict';

  const maxDuration = 15;
  const samplesPerSecond = 12;
  const invalidVideo = () => new Error('This browser couldn’t read that video. Try an MP4 saved with H.264.');

  function waitFor(video, event, signal, start) {
    signal?.throwIfAborted();
    return new Promise((resolve, reject) => {
      const ready = () => finish(resolve);
      const failed = () => finish(reject, invalidVideo());
      const aborted = () => finish(reject, signal.reason);
      const timer = setTimeout(failed, 15000);
      function finish(callback, value) {
        clearTimeout(timer);
        video.removeEventListener(event, ready);
        video.removeEventListener('error', failed);
        signal?.removeEventListener('abort', aborted);
        callback(value);
      }
      video.addEventListener(event, ready);
      video.addEventListener('error', failed);
      signal?.addEventListener('abort', aborted);
      try { start(); } catch { failed(); }
    });
  }

  function closeVideo(video) {
    const url = video.src;
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }

  async function openVideo(file, signal) {
    signal?.throwIfAborted();
    const video = document.createElement('video');
    video.preload = 'auto';
    video.muted = true;
    video.playsInline = true;
    try {
      await waitFor(video, 'loadeddata', signal, () => {
        video.src = URL.createObjectURL(file);
        video.load();
      });
      return video;
    } catch (error) {
      closeVideo(video);
      throw error;
    }
  }

  async function seek(video, seconds, signal) {
    signal?.throwIfAborted();
    const previous = video.currentTime;
    if (previous === seconds && !video.seeking && video.readyState >= 2) return;
    // A completed seek may still expose the previous image to drawImage until
    // the frame reaches the compositor. Register before seeking, since the
    // presentation callback and seeked may arrive in either order.
    const videoCallback = typeof video.requestVideoFrameCallback === 'function';
    let pending, timer, finish;
    const presented = new Promise(resolve => { finish = resolve; });
    function onFrame(_, metadata) {
      const oldFrame = seconds > previous + 0.002 && metadata.mediaTime <= previous;
      if (oldFrame || metadata.mediaTime > seconds + 0.002) {
        pending = video.requestVideoFrameCallback(onFrame);
      } else finish();
    }
    if (videoCallback) pending = video.requestVideoFrameCallback(onFrame);
    try {
      await waitFor(video, 'seeked', signal, () => { video.currentTime = seconds; });
      signal?.throwIfAborted();
      if (!videoCallback) pending = requestAnimationFrame(finish);
      // Hidden tabs and seeks within a single frame may never present again.
      timer = setTimeout(finish, 80);
      signal?.addEventListener('abort', finish, {once:true});
      await presented;
      signal?.throwIfAborted();
    } finally {
      clearTimeout(timer);
      if (videoCallback) video.cancelVideoFrameCallback(pending);
      else cancelAnimationFrame(pending);
      signal?.removeEventListener('abort', finish);
    }
  }

  function canvas(width, height) {
    const image = document.createElement('canvas');
    image.width = width;
    image.height = height;
    return image;
  }

  async function readVideoSource(file, signal) {
    const first = await openVideo(file, signal);
    let duration, poster, lastTimestamp;
    try {
      if (!first.videoWidth || !first.videoHeight) throw invalidVideo();
      duration = first.duration;
      // MediaRecorder WebMs often omit the duration. Seeking past the end lets
      // the native demuxer find the final timestamp without playing the clip.
      if (!Number.isFinite(duration)) {
        await seek(first, 1e9, signal);
        duration = first.duration;
        if (!Number.isFinite(duration) && first.seekable.length) {
          duration = first.seekable.end(first.seekable.length - 1);
        }
        if (!Number.isFinite(duration)) throw invalidVideo();
        lastTimestamp = duration;
        // Chromium can report the final frame's start as the duration. Its
        // decoded VideoFrame also carries the final frame's display time.
        if (typeof VideoFrame === 'function') {
          try {
            const last = new VideoFrame(first);
            if (last.duration > 0) duration = Math.max(duration, (last.timestamp + last.duration) / 1e6);
            last.close();
          } catch { /* Older decoders provide only the demuxer's timestamp. */ }
        }
      }
      if (!(duration > 0)) throw invalidVideo();
      if (duration > maxDuration + 0.000001) throw new Error('Choose a video that’s 15 seconds or shorter.');
      // Some WebKit decoders signal loadeddata before the first image can be
      // drawn. An explicit seek within the first millisecond makes it ready.
      await seek(first, Math.min(0.001, duration / 2), signal);
      const scale = Math.min(1, 640 / Math.max(first.videoWidth, first.videoHeight));
      poster = canvas(Math.max(1, Math.round(first.videoWidth * scale)), Math.max(1, Math.round(first.videoHeight * scale)));
      poster.getContext('2d').drawImage(first, 0, 0, poster.width, poster.height);
    } finally {
      closeVideo(first);
    }
    const {width, height} = poster;
    function timeline(rate, gifTiming) {
      const frameCount = Math.max(1, Math.floor(duration * rate + 0.000001));
      // GIF stores centiseconds. Rounding the boundaries keeps the full runtime.
      const ticks = Math.max(1, Math.round(duration * 100));
      const boundary = i => gifTiming ? Math.round(i * ticks / frameCount) * 10 : i * duration * 1000 / frameCount;
      const delays = Array.from({length:frameCount}, (_, i) => boundary(i + 1) - boundary(i));
      const sampleTime = i => i === 0 ? 0 : (i + 0.5) * duration / frameCount;

      async function* frames(signal, indices = delays.keys()) {
        let video, image;
        try {
          for (const index of indices) {
            signal?.throwIfAborted();
            if (index === 0) {
              yield {canvas:poster, index, delay:delays[index]};
              continue;
            }
            if (!video) {
              video = await openVideo(file, signal);
              image = canvas(width, height);
            }
            const time = index === frameCount - 1 && lastTimestamp !== undefined
              ? lastTimestamp : sampleTime(index);
            await seek(video, time, signal);
            const context = image.getContext('2d');
            context.clearRect(0, 0, width, height);
            context.drawImage(video, 0, 0, width, height);
            yield {canvas:image, index, delay:delays[index]};
          }
        } finally {
          if (video) closeVideo(video);
          if (image) image.width = 0;
        }
      }
      return {kind:'video', width, height, duration, frameCount, delays, repeat:0, poster, frames};
    }

    const preview = timeline(samplesPerSecond, true);
    let movie;
    preview.file = file;
    preview.movieTimeline = () => {
      movie ??= timeline(24, false);
      movie.fromPreviewFrame = index => index === 0 ? 0 : Math.min(movie.frameCount - 1,
        Math.floor((index + 0.5) * movie.frameCount / preview.frameCount));
      movie.fitFrameIndex = movie.fromPreviewFrame(preview.fitFrameIndex || 0);
      movie.fitDetected = preview.fitDetected;
      movie.fitPoster = preview.fitPoster;
      return movie;
    };
    return preview;
  }

  window.ClownVideoSource = {readVideoSource};
})();
